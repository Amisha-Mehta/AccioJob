import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 3219;
const stateFile = path.join(root, '.data', `chat-smoke-${process.pid}.json`);
const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { ...process.env, PORT: String(port), TWIGGY_ORDER_STEP_MS: '300', TWIGGY_NOW_ISO: '2026-12-26T18:00:00+05:30', TWIGGY_STATE_PATH: stateFile, LLM_BASE_URL: '', LLM_API_KEY: '', LLM_MODEL: '' }, stdio: 'ignore' });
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
  const remove = await chat('remove kadaipaneer');
  if (!/Removed Kadai Paneer/i.test(remove.message) || remove.cart || (await request('/api/cart', 'GET', undefined, token)).items.length !== 1) throw new Error('Removing a partial cart item name did not remove the right dish');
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
  const editUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 1000 });
  await request('/api/cart/items', 'POST', { dish_id: 'D0001', quantity: 1 }, editUser.token);
  const editChat = (message) => request('/api/chat', 'POST', { message }, editUser.token);
  const doubled = await editChat('make it two');
  if (!doubled.needs_confirmation || doubled.cart.items[0].quantity !== 2) throw new Error('Natural-language quantity edit did not update and preview the cart');
  const swapped = await editChat('swap the dosa for something less spicy');
  if (!swapped.needs_confirmation || swapped.cart.items.length !== 1 || swapped.cart.items[0].quantity !== 2 || swapped.cart.items[0].dish.spice_level >= 4) throw new Error('Targeted less-spicy swap did not preserve quantity and reduce spice');
  const allergyUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  const allergyResponse = await request('/api/chat', 'POST', { message: "I'm allergic to peanut; order something vegetarian under 500" }, allergyUser.token);
  const allergyCart = allergyResponse.cart || await request('/api/cart', 'GET', undefined, allergyUser.token);
  if (allergyCart.items.some((line) => line.dish.allergens.includes('peanut'))) throw new Error('An allergy mentioned in the current message was not enforced');
  const profileChangeUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  await request('/api/cart/items', 'POST', { dish_id: 'D0010', quantity: 1 }, profileChangeUser.token);
  await request('/api/me', 'PATCH', { allergens: ['peanuts'] }, profileChangeUser.token);
  let unsafePreviewAccepted = false;
  try { await request('/api/orders/preview', 'POST', {}, profileChangeUser.token); unsafePreviewAccepted = true; } catch {}
  if (unsafePreviewAccepted) throw new Error('A cart item became orderable after profile allergens changed');
  const secondUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const cuisine = await request('/api/chat', 'POST', { message: 'Chinese' }, secondUser.token);
  if (!cuisine.restaurants?.length || cuisine.needs_confirmation || cuisine.restaurants[0].rating < cuisine.restaurants.at(-1).rating) throw new Error('Cuisine choice did not show restaurants sorted by dataset rating');
  const browseMenu = await request('/api/chat', 'POST', { message: 'menu' }, secondUser.token);
  if (!browseMenu.restaurants?.length) throw new Error('A bare menu request did not show restaurant choices');
  const chosenMenu = await request('/api/chat', 'POST', { message: `show menu at ${cuisine.restaurants[0].name}` }, secondUser.token);
  if (!chosenMenu.menu?.items?.length || chosenMenu.menu.restaurant.id !== cuisine.restaurants[0].id) throw new Error('Choosing a restaurant did not open its menu');
  const streamUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  const streamResponse = await fetch(`${base}/api/chat/stream`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${streamUser.token}` }, body: JSON.stringify({ message: 'Something spicy and vegetarian under 500' }) });
  const streamBody = await streamResponse.text();
  if (!streamResponse.headers.get('content-type')?.includes('text/event-stream') || !streamBody.includes('event: status') || !streamBody.includes('event: delta') || !streamBody.includes('event: complete') || !streamBody.includes('"name":"preview_order"')) throw new Error('SSE chat did not stream the reply and readable tool activity');
  const usualUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
  await request('/api/cart/items', 'POST', { dish_id: 'D0001', quantity: 1 }, usualUser.token);
  const usualPreview = await request('/api/orders/preview', 'POST', {}, usualUser.token);
  await request('/api/orders', 'POST', { confirmation_id: usualPreview.confirmation_id }, usualUser.token);
  const usual = await request('/api/chat', 'POST', { message: 'my usual' }, usualUser.token);
  if (!usual.needs_confirmation || usual.cart?.items.length !== 1 || usual.cart.items[0].dish.id !== 'D0001' || !usual.tool_calls.some((x) => x.name === 'get_menu')) throw new Error('Preference memory did not safely restore the latest previous order');
  const usualPlaced = await request('/api/chat', 'POST', { message: 'yes' }, usualUser.token);
  if (!usualPlaced.order?.id || usualPlaced.order.status !== 'PLACED') throw new Error('Confirmed chat order did not return its tracking handle');
  const trackingResponse = await fetch(`${base}/api/orders/${usualPlaced.order.id}/stream`, { headers: { authorization: `Bearer ${usualUser.token}` } });
  const trackingText = await trackingResponse.text();
  if (!trackingResponse.headers.get('content-type')?.includes('text/event-stream') || !trackingText.includes('event: status') || !['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'].every((status) => trackingText.includes(status))) throw new Error('Order tracking stream did not push the complete lifecycle');
  const thirdUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  await request('/api/cart/items', 'POST', { dish_id: 'D0001', quantity: 1 }, thirdUser.token);
  const thirdCuisine = await request('/api/chat', 'POST', { message: 'Chinese' }, thirdUser.token);
  const thirdMenu = await request('/api/chat', 'POST', { message: `show menu at ${thirdCuisine.restaurants[0].name}` }, thirdUser.token);
  const switchRestaurant = await request('/api/chat', 'POST', { message: `add ${thirdMenu.menu.items[0].name}` }, thirdUser.token);
  if (!/keep the current cart|start over/i.test(switchRestaurant.message)) throw new Error('Adding from a different restaurant did not ask before switching carts');
  const switched = await request('/api/chat', 'POST', { message: 'no' }, thirdUser.token);
  if (!switched.needs_confirmation || switched.cart?.items.length !== 1 || switched.cart.items[0].dish.restaurant_id !== thirdMenu.menu.restaurant.id) throw new Error('Starting over did not add the item from the selected restaurant');
  const budgetUser = await request('/api/eval/token', 'POST', { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  const budgetChat = (message) => request('/api/chat', 'POST', { message }, budgetUser.token);
  const budgetRestaurants = await budgetChat('menu');
  let budgetDish = null;
  for (const restaurant of budgetRestaurants.restaurants || []) {
    const candidate = await budgetChat(`show menu at ${restaurant.name}`);
    budgetDish = candidate.menu?.items.find((item) => item.price > 250 && item.price <= 500);
    if (budgetDish) break;
  }
  if (!budgetDish) throw new Error('Dataset has no safe menu item priced between ₹251 and ₹500 for the budget test');
  const oneItem = await budgetChat(`add ${budgetDish.name}`);
  if (!oneItem.needs_confirmation || oneItem.cart.subtotal > 500) throw new Error('Item within the saved budget did not add normally');
  const budgetAsk = await budgetChat('make it two');
  if (!/above your saved ₹500 budget/i.test(budgetAsk.message) || budgetAsk.cart.subtotal !== oneItem.cart.subtotal) throw new Error('Over-budget quantity change was not stopped before changing the cart');
  const budgetAccepted = await budgetChat('yes');
  if (!budgetAccepted.needs_confirmation || budgetAccepted.cart.subtotal <= 500) throw new Error('Explicit budget approval did not continue to a visible order preview');
  let bypassBudget = false;
  try { await request('/api/orders', 'POST', { confirmation_id: budgetAccepted.cart.confirmation_id }, budgetUser.token); bypassBudget = true; } catch {}
  if (bypassBudget) throw new Error('Commerce API placed an over-budget order without explicit budget approval');
  const budgetPlaced = await budgetChat('yes');
  if (!budgetPlaced.order?.id || budgetPlaced.order.total <= 500) throw new Error('Explicit budget approval could not place the confirmed order');
  console.log(JSON.stringify({ menuQuestion: 'shows restaurant choices', restaurantSelection: 'opens selected dataset menu', streaming: 'streams reply and readable tool activity', preferenceMemory: 'restores the latest safe order and previews it', liveOrderTracking: 'pushes authenticated lifecycle events to chat', crossRestaurantAdd: 'asks before switching and resumes after start over', menuSelection: 'adds and previews', quantityEdit: 'updates named/current line and previews', targetedSwap: 'uses the referenced cart item and preserves quantity', currentTurnAllergen: 'blocks allergens mentioned in the message', changedProfileGuard: 'rechecks existing cart before preview', partialNameRemoval: 'removes the requested cart dish', noToOrder: 'declines and preserves cart', typoTolerantStartOver: 'clears old cart and resumes pending request', noodlesThenStartOver: 'places noodles in the new preview', savedBudgetOverrun: 'asks before edit, then places after approval' }, null, 2));
} finally {
  child.kill();
  if (fs.existsSync(stateFile)) fs.rmSync(stateFile, { force: true });
}
