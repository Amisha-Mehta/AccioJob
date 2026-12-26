import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 3218;
const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { ...process.env, NODE_ENV: 'test', ENABLE_EVAL_AUTH: 'true', PORT: String(port), TWIGGY_NOW_ISO: '2026-12-26T18:00:00+05:30', TWIGGY_STATE_PATH: path.join(root, '.data', `mcp-smoke-${process.pid}.json`), LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
async function post(route, body, token) {
  return fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
}
try {
  let ready = false;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/health`)).ok) { ready = true; break; } } catch {} await new Promise((r) => setTimeout(r, 100)); }
  if (!ready) throw new Error('Server did not start');
  const tokenResponse = await post('/api/eval/token', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const { token } = await tokenResponse.json();
  const initialized = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smoke-test', version: '1.0' } } }, token);
  const init = await initialized.json();
  if (!init.result?.capabilities?.tools) throw new Error('MCP initialize did not advertise tools');
  const listed = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, token);
  const tools = (await listed.json()).result?.tools || [];
  const names = tools.map((x) => x.name);
  for (const name of ['search_restaurants','get_menu','add_to_cart','view_cart','preview_order','place_order','track_order','cancel_order']) if (!names.includes(name)) throw new Error(`Missing MCP tool ${name}`);
  if (tools.some((tool) => !tool.outputSchema || tool.outputSchema.type !== 'object' || tool.outputSchema.additionalProperties === true)) throw new Error('Every MCP tool must publish a typed, closed object output schema');
  let requestId = 3;
  async function tool(name, args, bearer = token) {
    const result = await post('/mcp', { jsonrpc: '2.0', id: requestId++, method: 'tools/call', params: { name, arguments: args } }, bearer);
    return (await result.json()).result;
  }
  const call = await tool('search_restaurants', { city: 'Bengaluru', vegetarian: true, limit: 3 });
  if (call?.isError || !Array.isArray(call?.structuredContent?.restaurants)) throw new Error('MCP search_restaurants failed');
  const peanutDish = JSON.parse(fs.readFileSync(path.join(root, 'data/dishes.json'), 'utf8')).find((d) => d.allergens.includes('peanut') && d.veg_type === 'veg');
  const blocked = await tool('add_to_cart', { dish_id: peanutDish.id, quantity: 1 });
  if (!blocked?.isError) throw new Error('MCP allowed a dish containing a profile allergen');
  const overBudget = await tool('add_to_cart', { dish_id: 'D0001', quantity: 1, max_total: 1 });
  if (!overBudget?.isError) throw new Error('MCP ignored the requested cart budget');
  const added = await tool('add_to_cart', { dish_id: 'D0001', quantity: 1 });
  if (added?.isError) throw new Error(`MCP could not add a safe dish: ${added.content?.[0]?.text}`);
  const secondToken = (await (await post('/api/eval/token', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 })).json()).token;
  const isolatedCart = await tool('view_cart', {}, secondToken);
  if (isolatedCart?.structuredContent?.items?.length) throw new Error('MCP leaked a cart between users');
  const preview = await tool('preview_order', {});
  const confirmationId = preview?.structuredContent?.confirmation_id;
  if (preview?.isError || !confirmationId) throw new Error('MCP did not produce a confirmation ID');
  const placed = await tool('place_order', { confirmation_id: confirmationId });
  if (placed?.isError || placed.structuredContent.status !== 'PLACED') throw new Error('MCP could not place with a valid confirmation');
  const tracked = await tool('track_order', { order_id: placed.structuredContent.id });
  if (tracked?.isError || tracked.structuredContent.status !== 'PLACED') throw new Error('MCP order tracking failed');
  const budgetToken = (await (await post('/api/eval/token', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1 })).json()).token;
  const budgetAdd = await tool('add_to_cart', { dish_id: 'D0001', quantity: 1 }, budgetToken);
  if (budgetAdd?.isError) throw new Error('MCP could not prepare the budget-confirmation case');
  const budgetPreview = await tool('preview_order', {}, budgetToken);
  const budgetConfirmationId = budgetPreview?.structuredContent?.confirmation_id;
  if (!budgetConfirmationId || budgetPreview.structuredContent.requires_budget_confirmation !== true) throw new Error('MCP preview did not flag a total above the saved budget');
  const bypassBudget = await tool('place_order', { confirmation_id: budgetConfirmationId }, budgetToken);
  if (!bypassBudget?.isError) throw new Error('MCP placed an over-budget order without explicit budget confirmation');
  const budgetPlaced = await tool('place_order', { confirmation_id: budgetConfirmationId, confirm_budget: true }, budgetToken);
  if (budgetPlaced?.isError || budgetPlaced.structuredContent.status !== 'PLACED') throw new Error('MCP could not place after explicit saved-budget approval');
  const unauthorized = await post('/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }, 'invalid-token');
  if (unauthorized.status !== 401) throw new Error('MCP accepted an invalid bearer token');
  console.log(JSON.stringify({ initialize: 'ok', tools: names.length, toolCall: 'ok', allergenBlocked: 'yes', budgetBlocked: 'requires explicit approval above saved budget', userIsolation: 'ok', confirmationAndPlacement: 'ok', tracking: 'ok', invalidToken: 'rejected', sessionHeader: initialized.headers.get('mcp-session-id') ? 'present' : 'missing' }, null, 2));
} finally {
  child.kill();
  const stateFile = path.join(root, '.data', `mcp-smoke-${process.pid}.json`);
  if (fs.existsSync(stateFile)) fs.rmSync(stateFile, { force: true });
}
