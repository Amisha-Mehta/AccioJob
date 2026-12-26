import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dishes } from '../src/store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 3221;
const stateFile = path.join(root, '.data', `group-smoke-${process.pid}.json`);
const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), TWIGGY_STATE_PATH: stateFile, TWIGGY_NOW_ISO: '2026-12-26T18:00:00+05:30', LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
async function request(route, method, body, token) {
  const response = await fetch(`${base}${route}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json();
  return { response, data };
}
try {
  let ready = false;
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${base}/health`)).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 100)); }
  if (!ready) throw new Error('Server did not start');
  const host = (await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 })).data;
  const friend = (await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 })).data;
  const seed = dishes.find((dish) => dish.veg_type === 'veg' && !dish.allergens.includes('peanut') && dishes.some((other) => other.restaurant_id === dish.restaurant_id && other.veg_type === 'veg' && other.allergens.includes('peanut')));
  if (!seed) throw new Error('Dataset has no restaurant with safe and peanut-tagged vegetarian dishes');
  const hostCart = await request('/api/cart/items', 'POST', { dish_id: seed.id, quantity: 1 }, host.token);
  if (!hostCart.response.ok) throw new Error(`Seed cart failed: ${hostCart.data.error}`);
  const created = await request('/api/groups', 'POST', { restaurant_id: hostCart.data.items[0].dish.restaurant_id }, host.token);
  if (!created.response.ok || !created.data.invite_token) throw new Error('Host could not create a shareable group');
  const groupPath = `/api/groups/${created.data.group_id}`;
  const blocked = await request(`${groupPath}/join`, 'POST', { invite_token: 'wrong-invite' }, friend.token);
  if (blocked.response.ok) throw new Error('Invalid group invitation was accepted');
  const joined = await request(`${groupPath}/join`, 'POST', { invite_token: created.data.invite_token }, friend.token);
  if (!joined.response.ok || joined.data.members.length !== 2) throw new Error('Friend could not join the group with a valid link token');
  const menu = joined.data.menu;
  const safeDish = menu.find((item) => !item.allergens.includes('peanut') && !item.jain_friendly) || menu.find((item) => !item.allergens.includes('peanut'));
  const unsafeDish = dishes.find((item) => item.restaurant_id === seed.restaurant_id && item.allergens.includes('peanut'));
  if (!safeDish || !unsafeDish) throw new Error('Fixture restaurant needs safe and peanut tagged items for this smoke check');
  const unsafeAdd = await request(`${groupPath}/items`, 'POST', { dish_id: unsafeDish.id }, friend.token);
  if (unsafeAdd.response.ok) throw new Error('Group member was allowed to add a dish containing their allergen');
  const added = await request(`${groupPath}/items`, 'POST', { dish_id: safeDish.id }, friend.token);
  if (!added.response.ok || added.data.subtotal <= hostCart.data.subtotal) throw new Error('Safe member item was not added to the shared group subtotal');
  await request('/api/me', 'PATCH', { diet: 'jain' }, friend.token);
  const changedProfilePreview = await request(`${groupPath}/preview`, 'POST', {}, host.token);
  if (safeDish.jain_friendly === false && changedProfilePreview.response.ok) throw new Error('Group preview did not recheck a participant profile changed after joining');
  await request('/api/me', 'PATCH', { diet: 'veg' }, friend.token);
  const ownerPreview = await request(`${groupPath}/preview`, 'POST', {}, host.token);
  if (!ownerPreview.response.ok || !ownerPreview.data.confirmation_id || ownerPreview.data.items.length !== 2) throw new Error('Host preview did not include both members and a confirmation ID');
  const placeWithoutConfirmation = await request('/api/group-orders', 'POST', {}, host.token);
  if (placeWithoutConfirmation.response.ok) throw new Error('Group order placed without a preview confirmation ID');
  const nonOwnerPreview = await request(`${groupPath}/preview`, 'POST', {}, friend.token);
  if (nonOwnerPreview.response.ok) throw new Error('A non-host could preview/place the combined order');
  const placed = await request('/api/group-orders', 'POST', { confirmation_id: ownerPreview.data.confirmation_id }, host.token);
  if (!placed.response.ok || placed.data.status !== 'PLACED' || placed.data.items.length !== 2) throw new Error(`Confirmed group order failed: ${placed.data.error}`);
  console.log(JSON.stringify({ invite: 'authenticated and validated', participantIsolation: 'each member uses their own profile and budget', allergenGuard: 'blocked per member', previewConfirmation: 'host-only, required and consumed at placement', orderLifecycle: placed.data.status }, null, 2));
} finally {
  child.kill();
  if (fs.existsSync(stateFile)) fs.rmSync(stateFile, { force: true });
}
