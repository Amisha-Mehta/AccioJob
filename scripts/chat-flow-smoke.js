import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 3219;
const stateFile = path.join(root, '.data', `chat-smoke-${process.pid}.json`);
const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), TWIGGY_NOW_ISO: '2026-12-26T18:00:00+05:30', TWIGGY_STATE_PATH: stateFile, LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
async function request(route, method, body, token) {
  const response = await fetch(`${base}${route}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
try {
  let ready = false;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/health`)).ok) { ready = true; break; } } catch {} await new Promise((r) => setTimeout(r, 100)); }
  if (!ready) throw new Error('Server did not start');
  const { token } = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const chat = (message) => request('/api/chat', 'POST', { message }, token);
  const first = await chat('Something spicy and vegetarian under ₹300');
  if (!first.needs_confirmation || !first.cart) throw new Error('Expected an initial cart preview');
  const menu = await chat('Where can I see the menu?');
  if (!menu.menu?.items?.length || !menu.tool_calls.some((x) => x.name === 'get_menu')) throw new Error('Menu question did not show a safe menu');
  const add = await chat(`add ${menu.menu.items[0].name}`);
  if (!add.needs_confirmation || add.cart.items.length !== 2) throw new Error('Adding a menu item did not update and preview the cart');
  const decline = await chat('no');
  if (!/will not place/i.test(decline.message) || !decline.message.includes('still here')) throw new Error('No did not decline the order while preserving the cart');
  const newRequest = await chat('a dessert under ₹250');
  if (!/keep it|start over/i.test(newRequest.message)) throw new Error('New request did not ask what to do with the existing cart');
  const clearAndResume = await chat('start overe');
  if (!clearAndResume.needs_confirmation || clearAndResume.cart?.items.length !== 1 || clearAndResume.cart.items[0].dish.name.toLowerCase().includes('masala dosa')) throw new Error('Typo-tolerant start over did not clear the old cart and resume the pending dessert request');
  const noodles = await chat('Noodles');
  if (!/keep it|start over/i.test(noodles.message)) throw new Error('New noodle request did not ask how to handle the existing cart');
  const noodlesStarted = await chat('start overe');
  if (!noodlesStarted.needs_confirmation || !noodlesStarted.cart?.items.some((x) => /noodle/i.test(x.dish.name))) throw new Error('The exact Noodles then start overe flow did not resume with a noodle item');
  console.log(JSON.stringify({ menuQuestion: 'shows menu', menuSelection: 'adds and previews', noToOrder: 'declines and preserves cart', typoTolerantStartOver: 'clears old cart and resumes pending request', noodlesThenStartOver: 'places noodles in the new preview' }, null, 2));
} finally {
  child.kill();
  if (fs.existsSync(stateFile)) fs.rmSync(stateFile, { force: true });
}
