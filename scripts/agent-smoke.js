import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appPort = 3220;
const providerPort = 3221;
const stateFile = path.join(root, '.data', `agent-smoke-${process.pid}.json`);
let providerCalls = 0;
let toolsCanPlaceOrder = false;
const provider = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    toolsCanPlaceOrder ||= (body.tools || []).some((tool) => tool.function?.name === 'place_order');
    const latestUserText = [...(body.messages || [])].reverse().find((message) => message.role === 'user')?.content || '';
    if (latestUserText === 'Could you clarify my dinner options?') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'mock provider unavailable' } }));
      return;
    }
    providerCalls++;
    const tool = providerCalls === 1
      ? { id: 'call_add', function: { name: 'add_to_cart', arguments: JSON.stringify({ dish_id: 'D0001', quantity: 1, max_total: 500 }) } }
      : { id: 'call_preview', function: { name: 'preview_order', arguments: '{}' } };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ type: 'function', ...tool }] }, finish_reason: 'tool_calls' }] }));
  });
});
const child = spawn(process.execPath, ['src/server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(appPort), TWIGGY_NOW_ISO: '2026-12-26T18:00:00+05:30', TWIGGY_STATE_PATH: stateFile, LLM_BASE_URL: `http://127.0.0.1:${providerPort}/v1`, LLM_API_KEY: 'smoke-only', LLM_MODEL: 'mock-tool-model' },
  stdio: 'ignore'
});
const base = `http://127.0.0.1:${appPort}`;
async function request(route, method, body, token) {
  const response = await fetch(`${base}${route}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
try {
  await new Promise((resolve, reject) => provider.listen(providerPort, '127.0.0.1', resolve).once('error', reject));
  let ready = false;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/health`)).ok) { ready = true; break; } } catch {} await new Promise((r) => setTimeout(r, 100)); }
  if (!ready) throw new Error('Server did not start');
  const { token } = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const preview = await request('/api/chat', 'POST', { message: 'Help me choose dinner, please.' }, token);
  if (!preview.needs_confirmation || preview.cart?.items.length !== 1 || preview.tool_calls.map((x) => x.name).join(',') !== 'add_to_cart,preview_order') throw new Error('Agent did not add and preview through typed commerce tools');
  if (toolsCanPlaceOrder) throw new Error('Agent was exposed to the order placement tool');
  const placed = await request('/api/chat', 'POST', { message: 'yes' }, token);
  if (!/Order placed/.test(placed.message) || !placed.tool_calls.some((x) => x.name === 'place_order')) throw new Error('Separate user confirmation did not place the order');
  const fallbackUser = await request('/api/eval/token', 'POST', { diet: 'veg', city: 'Bengaluru', budget: 500 });
  const fallback = await request('/api/chat', 'POST', { message: 'Could you clarify my dinner options?' }, fallbackUser.token);
  if (/Agent API returned HTTP/.test(fallback.message)) throw new Error('Provider 503 escaped to the user instead of falling back to local clarification');
  console.log(JSON.stringify({ agentToolCalls: providerCalls, orderToolHiddenFromAgent: true, userConfirmationRequired: true, provider503: 'local fallback shown' }, null, 2));
} finally {
  child.kill();
  await new Promise((resolve) => provider.close(resolve));
  if (fs.existsSync(stateFile)) fs.rmSync(stateFile, { force: true });
}
