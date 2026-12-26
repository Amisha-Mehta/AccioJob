import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function loadLocalEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[match[1]] = value;
  }
}
loadLocalEnv(path.join(root, '.env'));
const auth = await import('./auth.js');
const commerce = await import('./commerce.js');
const { restaurants, dishes, restaurantById, readState, mutate } = await import('./store.js');
const { handleMcp } = await import('./mcp.js');
const groups = await import('./groups.js');
const suggestions = await import('./suggestions.js');
const { agentConfigured, runAgent } = await import('./agent.js');
const { normalizeHinglishPrompt } = await import('./hinglish.js');
const port = Number(process.env.PORT || 3000);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const send = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*', 'Access-Control-Allow-Headers': 'authorization, content-type, mcp-session-id', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
async function bodyOf(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) throw new Error('Request body too large'); }
  return raw ? JSON.parse(raw) : {};
}
function userOf(req) { return commerce.userForToken(String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')); }
function mustUser(req) { const user = userOf(req); if (!user) throw Object.assign(new Error('A valid bearer token is required'), { status: 401 }); return user; }
function publicUser(u) { return { id: u.id, profile: u.profile }; }
function getCartRoute(user) { return commerce.viewCart(user); }

function ask(message, trace = []) { return { message, needs_confirmation: false, tool_calls: trace }; }
function askBudgetApproval(user, prompt, total, trace = [], cart = commerce.viewCart(user)) {
  const budget = Number(user.profile.budget ?? 500);
  mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_budget_ack: true, pending_request: prompt, pending_budget_total: total, pending_budget_limit: budget }; });
  return { ...ask(`This would bring your cart to ₹${total}, above your saved ₹${budget} budget. Should I add it and continue? Reply yes to approve or no to keep the cart within budget.`, trace), cart, budget_warning: { budget, proposed_total: total } };
}
function requestedBudget(prompt) {
  const amountBeforeEta = String(prompt || '').match(/^\s*(?:₹|rs\.?\s*)?([\d,]+)\s+(?:within|in)\s+\d+\s*(?:minutes?|mins?)\b/i);
  if (amountBeforeEta) return Number(amountBeforeEta[1].replaceAll(',', ''));
  const match = String(prompt || '').match(/(?:under|below|less than|within)\s*[₹rs. ]*([\d,]+)/i);
  return match ? Number(match[1].replaceAll(',', '')) : null;
}
function requestedEta(prompt) {
  return Number(String(prompt || '').match(/\b(?:within|in|under)\s+(\d+)\s*(?:minutes?|mins?)\b/i)?.[1] || 0) || null;
}
function restaurantChoices(user, cuisine = undefined, maxPrice = null, openNow = true, maxEta = null) {
  const cuisineFilters = cuisine?.toLowerCase() === 'indian' ? ['North Indian', 'South Indian'] : [cuisine];
  const found = cuisineFilters.flatMap((cuisineFilter) => commerce.searchRestaurants(user, { city: user.profile.city, ...(cuisineFilter ? { cuisine: cuisineFilter } : {}), ...(maxPrice ? { max_price: maxPrice } : {}), ...(maxEta ? { max_eta: maxEta } : {}), open_now: openNow, limit: 50 }));
  return [...new Map(found.filter((restaurant) => !maxPrice || restaurant.safe_menu_items > 0).map((restaurant) => [restaurant.id, restaurant])).values()].sort((a, b) => b.rating - a.rating).slice(0, 8);
}
function cuisineFromPrompt(prompt) {
  const lowered = prompt.toLowerCase();
  const cuisines = [...new Set(restaurants.map((r) => r.cuisine))].sort((a, b) => b.length - a.length);
  const cuisine = cuisines.find((value) => lowered.includes(value.toLowerCase())) || (/\bindian\b/i.test(lowered) ? 'Indian' : null);
  if (!cuisine) return null;
  const clearDishRequest = /\b(order|chicken|paneer|prawn|dosa|noodles?|ramen|pasta|pizza|burger|dessert|rice|curry|egg|for\s+(?:two|three|four|\d+)|\d+\s+(?:items?|meals?|dishes?|people))\b/i.test(prompt);
  return clearDishRequest ? null : cuisine;
}
function normItem(value) { return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function promptAllergens(prompt) {
  if (!/\b(?:allerg(?:y|ic)|intoleran\w*|without|free\s+of|free\s+from|avoid|no|can't\s+have|cannot\s+have)\b/i.test(prompt)) return [];
  const rules = [
    [/\bpeanuts?\b/i, 'peanut'],
    [/\b(?:tree\s+)?nuts?\b|\b(?:almonds?|walnuts?)\b/i, 'tree_nut'],
    [/\b(?:tree\s+)?nuts?\b/i, 'peanut'],
    [/\b(?:dairy|milk|milk\s+products?)\b/i, 'dairy'],
    [/\beggs?\b/i, 'egg'],
    [/\bgluten\b/i, 'gluten'],
    [/\b(?:soy|soya|soybeans?)\b/i, 'soy'],
    [/\b(?:shellfish|prawns?|shrimp)\b/i, 'shellfish']
  ];
  return [...new Set(rules.filter(([pattern]) => pattern.test(prompt)).map(([, allergen]) => allergen))];
}
async function chat(user, text) {
  const prompt = normalizeHinglishPrompt(text);
  const mentionedAllergens = promptAllergens(prompt);
  if (mentionedAllergens.length) user = { ...user, profile: { ...user.profile, allergens: [...new Set([...(user.profile.allergens || []), ...mentionedAllergens])] } };
  if (!prompt) return ask('Tell me what you would like to eat, and include any budget or delivery-time limits.');
  const yes = /^(yes|yeah|yep|confirm|place it|order it|go ahead|looks good|keep it|keep the cart)[!. ]*$/i.test(prompt);
  const no = /^(no|nope|nah)\b/i.test(prompt);
  const startOver = /^(?:start\s+over+e?|start\s+again|start\s+fresh|clear(?:\s+it|\s+the\s+cart)?|discard)(?:[\s,.!]|$)/i.test(prompt);
  const history = readState().chat?.[user.id] || {};
  const trace = [];
  if (history.awaiting_budget_ack) {
    if (yes) {
      mutate((s) => { s.chat[user.id].awaiting_budget_ack = false; s.chat[user.id].budget_ack = true; });
      return await chat(user, history.pending_request);
    }
    if (no) {
      mutate((s) => { delete s.chat[user.id]; });
      return ask('Okay, I will keep it within your saved budget. What would you like instead?');
    }
    return ask('Would you like to continue above your saved budget? Reply “yes” or “no”.');
  }
  if (history.awaiting_cart_decision) {
    if (no || startOver) {
      const pendingRequest = history.pending_request;
      const pendingRestaurantId = history.pending_restaurant_id || history.active_restaurant_id;
      const cart = commerce.clearCart(user);
      mutate((s) => { delete s.chat[user.id]; });
      if (pendingRequest) {
        if (pendingRestaurantId) mutate((s) => { s.chat ||= {}; s.chat[user.id] = { active_restaurant_id: pendingRestaurantId }; });
        return await chat(user, pendingRequest);
      }
      return { ...ask('Okay, I cleared the cart. What would you like to look for instead?'), cart };
    }
    if (yes) {
      mutate((s) => { s.chat[user.id].awaiting_cart_decision = false; });
      const restaurant = restaurantById.get(history.active_restaurant_id);
      if (history.pending_restaurant_id) {
        mutate((s) => { delete s.chat[user.id].pending_request; delete s.chat[user.id].pending_restaurant_id; });
        return ask(`I’ll keep the current cart${restaurant ? ` from ${restaurant.name}` : ''}. The item from the other restaurant was not added. Add from this cart’s restaurant, or start over to switch.`);
      }
      return ask(`I’ll keep the current cart${restaurant ? ` from ${restaurant.name}` : ''}. What would you like to change or add?`);
    }
  }
  if (yes && history.confirmation_id) {
    if (history.high_value && !history.high_value_ack) {
      mutate((s) => { s.chat[user.id].high_value_ack = true; });
      return ask(`This order is ₹${history.total}, above ₹2,000. Please reply yes once more to confirm this amount.`, trace);
    }
    const order = commerce.placeOrder(user, history.confirmation_id, history.high_value_ack === true, history.budget_ack === true);
    mutate((s) => { delete s.chat[user.id]; });
    trace.push({ name: 'place_order', result: { id: order.id, status: order.status, total: order.total } });
    return { ...ask(`Order placed. Your order ID is ${order.id}; it is now ${order.status}.`, trace), order: { id: order.id, status: order.status, total: order.total } };
  }
  if (no && history.confirmation_id) {
    commerce.discardConfirmation(user, history.confirmation_id);
    mutate((s) => { if (s.chat?.[user.id]) { delete s.chat[user.id].confirmation_id; delete s.chat[user.id].high_value; delete s.chat[user.id].high_value_ack; } });
    return ask('No problem. I will not place the order. Your cart is still here if you want to edit it or preview it again.');
  }
  const current = commerce.viewCart(user);
  if (history.awaiting_remove_item) {
    const query = normItem(prompt);
    const matches = current.items.filter((line) => normItem(line.dish.name).includes(query) || query.includes(normItem(line.dish.name)));
    if (matches.length === 1) {
      const line = matches[0];
      const updated = commerce.setCartQuantity(user, line.dish.id, 0);
      mutate((s) => { if (s.chat?.[user.id]) delete s.chat[user.id].awaiting_remove_item; });
      trace.push({ name: 'view_cart', result: updated });
      return ask(`Removed ${line.dish.name}. Your cart subtotal is ₹${updated.subtotal}.`, trace);
    }
    if (matches.length > 1) return ask(`I found more than one match. Which one should I remove: ${matches.map((x) => x.dish.name).join(', ')}?`);
    return ask(`I couldn't find “${prompt}” in the cart. Which item should I remove?`);
  }
  if (/\b(?:my\s+usual|usual\s+order|same\s+as\s+(?:last\s+time|usual)|my\s+regular)\b/i.test(prompt)) {
    const requestedRestaurant = restaurants.filter((r) => prompt.toLowerCase().includes(r.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
    const pastOrders = Object.values(readState().orders || {}).filter((order) => order.user_id === user.id && order.status !== 'CANCELLED' && (!requestedRestaurant || order.restaurant_id === requestedRestaurant.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (!pastOrders.length) {
      if (requestedRestaurant) return ask(`I couldn't find a previous order from ${requestedRestaurant.name}. Would you like to browse its menu instead?`);
      return ask('I haven’t found a past order for your account yet. What cuisine or restaurant would you like to try first?');
    }
    if (current.items.length) {
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_cart_decision: true, pending_request: prompt, active_restaurant_id: current.items[0].dish.restaurant_id }; });
      return ask('Your cart already has items. Should I keep it, or start over to load your usual order? Reply “yes” to keep it or “no” to clear it.');
    }
    const previous = pastOrders[0];
    const menu = commerce.getMenu(user, previous.restaurant_id);
    if (!menu.restaurant.is_open) return ask(`${menu.restaurant.name} is closed right now. Would you like a safe option from another open restaurant?`);
    const available = new Map(menu.items.map((dish) => [dish.id, dish]));
    if (previous.items.some((line) => !available.has(line.dish_id))) return ask('One of the items from your last order is unavailable or no longer fits your saved preferences. Would you like to browse the restaurant menu?');
    const total = previous.items.reduce((sum, line) => sum + available.get(line.dish_id).price * line.quantity, 0);
    if (total > Number(user.profile.budget ?? 500) && !history.budget_ack) {
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_budget_ack: true, pending_request: prompt }; });
      return ask(`Your last order would total ₹${total}, above your saved budget of ₹${Number(user.profile.budget ?? 500)}. Would you like to continue with it?`);
    }
    trace.push({ name: 'get_menu', result: { restaurant_id: previous.restaurant_id, safe_items: menu.items.length } });
    for (const line of previous.items) {
      const cart = commerce.addToCart(user, line.dish_id, line.quantity);
      trace.push({ name: 'add_to_cart', result: cart });
    }
    return previewForChat(user, trace);
  }
  // A cuisine discovery request such as "show me the best Chinese restaurants"
  // contains "show me" but is asking for restaurants, not the active restaurant's menu.
  // Let the dataset-backed cuisine search below handle it before using chat history.
  if (/\b(menu|show me|browse|what.*available|what dishes)\b/i.test(prompt) && !cuisineFromPrompt(prompt)) {
    const requestedRestaurant = restaurants.find((r) => prompt.toLowerCase().includes(r.name.toLowerCase()));
    const restaurantId = requestedRestaurant?.id || current.items[0]?.dish.restaurant_id || history.active_restaurant_id;
    if (!restaurantId) return { ...ask('Choose a restaurant to open its menu. These are the highest-rated open options in your city.'), restaurants: restaurantChoices(user) };
    const menu = commerce.getMenu(user, restaurantId, history.menu_max_price ? { max_price: history.menu_max_price } : {});
    const menuRestaurant = restaurantById.get(restaurantId);
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), active_restaurant_id: restaurantId }; });
    trace.push({ name: 'get_menu', result: { restaurant_id: restaurantId, safe_items: menu.items.length } });
    return { ...ask(`${menuRestaurant.name} has ${menu.items.length} menu items that fit your saved diet and allergen preferences. Choose an item below to add it to your cart.`, trace), menu: { restaurant: menu.restaurant, items: menu.items } };
  }
  if (/\b(add|i(?:'|’)ll have|i want|choose)\b/i.test(prompt) && (history.active_restaurant_id || current.items.length)) {
    const restaurantId = history.active_restaurant_id || current.items[0].dish.restaurant_id;
    const menu = commerce.getMenu(user, restaurantId, history.menu_max_price ? { max_price: history.menu_max_price } : {});
    const lowered = prompt.toLowerCase();
    const compactPrompt = normItem(lowered.replace(/\b(add|i(?:'|’)?ll have|i want|choose)\b/ig, ''));
    const selected = menu.items.filter((d) => compactPrompt.includes(normItem(d.name)) || normItem(d.name).includes(compactPrompt)).sort((a, b) => b.name.length - a.name.length)[0];
    if (!selected) return ask(`I couldn’t match that to an item at ${restaurantById.get(restaurantId).name}. Choose an item from the menu list, or tell me part of its name.`);
    const quantityMatch = prompt.match(/\b(\d+)\s*(?:x|×)?\b/i);
    if (selected && current.items.some((line) => line.dish.restaurant_id !== restaurantId)) {
      const currentRestaurantId = current.items[0].dish.restaurant_id;
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_cart_decision: true, pending_request: `add ${selected.name}`, pending_restaurant_id: restaurantId, active_restaurant_id: currentRestaurantId }; });
      const currentRestaurant = restaurantById.get(currentRestaurantId);
      const requestedRestaurant = restaurantById.get(restaurantId);
      return ask(`Your cart has items from ${currentRestaurant.name}, and ${selected.name} is from ${requestedRestaurant.name}. Keep the current cart, or start over and add this item? Reply “yes” to keep it or “no” to start over.`);
    }
    const quantity = Number(quantityMatch?.[1] || 1);
    const proposedTotal = current.subtotal + selected.price * quantity;
    if (proposedTotal > Number(user.profile.budget ?? 500) && !history.budget_ack) return askBudgetApproval(user, `add ${selected.name}${quantity > 1 ? ` ${quantity} times` : ''}`, proposedTotal, trace, current);
    const cart = commerce.addToCart(user, selected.id, quantity);
    trace.push({ name: 'get_menu', result: { restaurant_id: restaurantId } }, { name: 'add_to_cart', result: cart });
    return previewForChat(user, trace);
  }
  if (/\b(preview|checkout|review my cart|review the cart)\b/i.test(prompt)) {
    try { return previewForChat(user, trace); } catch (error) { return ask(error.message); }
  }
  if (no && current.items.length) return ask('Okay, I will not place an order. Your cart stays here. Say “clear my cart” to remove it, or tell me what to change.');
  if (/\b(make it|change it|set it|make the|change the|set the)\b/i.test(prompt)) {
    if (!current.items.length) return ask('What would you like me to make two of?');
    const quantityText = prompt.match(/\b(?:to\s+)?(\d+)\b/i)?.[1] || (/\btwo\b/i.test(prompt) ? '2' : /\bthree\b/i.test(prompt) ? '3' : /\bfour\b/i.test(prompt) ? '4' : null);
    const mentioned = current.items.filter((line) => normItem(prompt).includes(normItem(line.dish.name)));
    const line = mentioned.length === 1 ? mentioned[0] : current.items.length === 1 ? current.items[0] : null;
    if (!line) return ask(`Which cart item should I change? ${current.items.map((x) => x.dish.name).join(', ')}.`);
    if (!quantityText) return ask(`What quantity should I set for ${line.dish.name}?`);
    const qty = Number(quantityText);
    const proposedTotal = current.subtotal - line.dish.price * line.quantity + line.dish.price * qty;
    if (proposedTotal > Number(user.profile.budget ?? 500) && !history.budget_ack) return askBudgetApproval(user, prompt, proposedTotal, trace, current);
    const updated = commerce.setCartQuantity(user, line.dish.id, qty);
    trace.push({ name: 'view_cart', result: updated });
    return previewForChat(user, trace);
  }
  if (/\b(remove|take out|delete)\b/i.test(prompt) && current.items.length) {
    const query = normItem(prompt.replace(/\b(remove|take out|delete)\b/ig, ''));
    const matches = current.items.filter((x) => normItem(x.dish.name).includes(query) || query.includes(normItem(x.dish.name)));
    if (matches.length > 1) return ask(`Which one should I remove: ${matches.map((x) => x.dish.name).join(', ')}?`);
    const line = matches[0];
    if (!line) {
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_remove_item: true }; });
      return ask(`Which cart item should I remove? You can say part of its name: ${current.items.map((x) => x.dish.name).join(', ')}.`);
    }
    const updated = commerce.setCartQuantity(user, line.dish.id, 0);
    trace.push({ name: 'view_cart', result: updated });
    return ask(`Removed ${line.dish.name}. Your cart subtotal is ₹${updated.subtotal}.`, trace);
  }
  if (history.pending_cuisine && /(?:\d|budget|₹|\brs\b|minutes?|\bmins?\b)/i.test(prompt)) {
    const maxPrice = requestedBudget(prompt) || Number(user.profile.budget ?? 500);
    const maxEta = requestedEta(prompt);
    const cuisine = history.pending_cuisine;
    const choices = restaurantChoices(user, cuisine, maxPrice, true, maxEta);
    if (choices.length) {
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_open_restaurants: false, menu_max_price: maxPrice, pending_cuisine: cuisine, pending_max_eta: maxEta }; });
      return { ...ask(`Got it — ${cuisine}, up to ₹${maxPrice}${maxEta ? ` and about ${maxEta} minutes delivery` : ''}. Here are the open matches in ${user.profile.city}; your saved budget will still be checked before ordering.`), restaurants: choices };
    }
    const closed = restaurantChoices(user, cuisine, maxPrice, false, maxEta).filter((restaurant) => !restaurant.is_open);
    const openingTimes = [...new Set(closed.map((restaurant) => restaurant.open_hours?.split('-')[0]).filter(Boolean))];
    const openingNote = openingTimes.length ? ` The dataset lists opening from ${openingTimes.join(', ')}.` : '';
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_open_restaurants: true, pending_cuisine: cuisine, pending_max_price: maxPrice, pending_max_eta: maxEta }; });
    return ask(`Samajh gaya — ${cuisine}, up to ₹${maxPrice}${maxEta ? ` and within ${maxEta} minutes` : ''}. There are no matching restaurants open in ${user.profile.city} right now.${openingNote} I’ll keep these limits for the next search.`);
  }
  const requestedCuisine = cuisineFromPrompt(prompt);
  if (requestedCuisine) {
    const maxPrice = requestedBudget(prompt);
    const choices = restaurantChoices(user, requestedCuisine, maxPrice);
    if (!choices.length) {
      const closed = restaurantChoices(user, requestedCuisine, maxPrice, false, requestedEta(prompt)).filter((restaurant) => !restaurant.is_open);
      if (closed.length) {
        const openingTimes = [...new Set(closed.map((restaurant) => restaurant.open_hours?.split('-')[0]).filter(Boolean))];
        const openingNote = openingTimes.length ? ` The dataset lists opening from ${openingTimes.join(', ')}.` : '';
        mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_open_restaurants: true, pending_cuisine: requestedCuisine, pending_max_price: maxPrice, pending_max_eta: requestedEta(prompt) }; });
        return ask(`Samajh gaya — you want ${requestedCuisine} food. The matching restaurants in ${user.profile.city} are closed right now (${closed.map((restaurant) => restaurant.name).join(', ')}).${openingNote} Want me to show any restaurants that are open now?`);
      }
      return ask(`Samajh gaya — you want ${requestedCuisine} food. I couldn't find an open ${requestedCuisine} restaurant in ${user.profile.city}${maxPrice ? ` with dishes under ₹${maxPrice}` : ''}. Want me to try another cuisine or city?`);
    }
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), menu_max_price: maxPrice }; });
    const budgetNote = maxPrice ? ` with menu items under ₹${maxPrice}` : '';
    return { ...ask(`Here are the top-rated open ${requestedCuisine} restaurants in ${user.profile.city}${budgetNote}. Choose one to view its menu; ratings and availability come from our restaurant dataset.`), restaurants: choices };
  }
  const openRestaurantRequest = /\b(?:show open restaurants|open restaurants|restaurants? open|any restaurants? open|find open restaurants)\b/i.test(prompt);
  const savedBudgetReminder = history.awaiting_open_restaurants
    && /\bbudget\b/i.test(prompt)
    && /\b(?:profile|saved|already|account|settings?)\b|\bmai\b/i.test(prompt);
  if (openRestaurantRequest || savedBudgetReminder) {
    const choices = restaurantChoices(user);
    const budgetNote = ` I’ll use your saved ₹${Number(user.profile.budget ?? 500)} maximum when checking the order.`;
    if (!choices.length) {
      const closed = restaurantChoices(user, undefined, null, false).filter((restaurant) => !restaurant.is_open);
      const openingTimes = [...new Set(closed.map((restaurant) => restaurant.open_hours?.split('-')[0]).filter(Boolean))];
      const nextOpenNote = openingTimes.length ? ` The dataset lists the next opening time as ${openingTimes.join(', ')}.` : '';
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_open_restaurants: true }; });
      return ask(`Abhi ${user.profile.city} mein koi restaurant open nahi hai.${nextOpenNote}${budgetNote} I can show options when they open, or you can ask me to check again later.`);
    }
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_open_restaurants: false, open_restaurant_results: true }; });
    trace.push({ name: 'search_restaurants', result: { city: user.profile.city, open_now: true, matches: choices.length } });
    return { ...ask(`Here are the highest-rated restaurants open now in ${user.profile.city}.${budgetNote} Choose one to see its menu.`), restaurants: choices };
  }
  if (current.items.length && /\b(swap|replace|less spicy)\b/i.test(prompt)) {
    const restaurantId = current.items[0].dish.restaurant_id;
    const mentioned = current.items.filter((line) => {
      const fullName = normItem(line.dish.name);
      if (fullName && normItem(prompt).includes(fullName)) return true;
      return line.dish.name.toLowerCase().split(/[^a-z]+/).filter((word) => word.length > 3 && !['regular', 'special', 'large', 'combo'].includes(word)).some((word) => prompt.toLowerCase().includes(word));
    });
    const target = mentioned.length === 1 ? mentioned[0] : current.items.length === 1 ? current.items[0] : null;
    if (!target) return ask(`Which cart item should I swap? ${current.items.map((x) => x.dish.name).join(', ')}.`);
    const maxSpice = /less spicy|milder/i.test(prompt) ? Math.min(2, target.dish.spice_level - 1) : 2;
    if (maxSpice < 0) return ask(`${target.dish.name} is already at the lowest spice level. Would you like a different kind of swap?`);
    const menu = commerce.getMenu(user, restaurantId, { max_spice: maxSpice });
    const replacement = menu.items.filter((d) => !current.items.some((x) => x.dish.id === d.id)).sort((a, b) => a.spice_level - b.spice_level || b.rating - a.rating)[0];
    if (!replacement) return ask('I could not find a safe less spicy replacement at this restaurant. Would you like to choose another restaurant?');
    const proposedTotal = current.subtotal - target.dish.price * target.quantity + replacement.price * target.quantity;
    if (proposedTotal > Number(user.profile.budget ?? 500) && !history.budget_ack) return askBudgetApproval(user, prompt, proposedTotal, trace, current);
    commerce.setCartQuantity(user, target.dish.id, 0);
    const cart = commerce.addToCart(user, replacement.id, target.quantity);
    trace.push({ name: 'get_menu', result: { restaurant_id: restaurantId, safe_items: menu.items.length } }, { name: 'add_to_cart', result: cart });
    return previewForChat(user, trace);
  }
  const orderWords = /\b(order|food|eat|lunch|dinner|breakfast|biryani|dosa|pizza|burger|curry|prawn|chicken|paneer|dessert|chinese|spicy|jain|vegetarian|veg|noodles?|ramen|pasta|soup|salad)\b/i.test(prompt);
  if (agentConfigured()) {
    if (current.items.length && orderWords) {
      mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_cart_decision: true, pending_request: prompt, active_restaurant_id: current.items[0].dish.restaurant_id }; });
      return ask('Your cart already has items. Should I keep it, or start over with this new request? Reply “yes” to keep it or “no” to clear it.');
    }
    try {
      const result = await runAgent(user, prompt);
      trace.push(...result.trace);
      if (result.preview) return previewForChat(user, trace, result.preview);
      if (result.needsPreview) return previewForChat(user, trace);
      return { ...ask(result.message, trace), ...(result.menu ? { menu: result.menu } : {}), ...(result.restaurants ? { restaurants: result.restaurants } : {}) };
    } catch {
      console.warn('Optional agent API unavailable; using the local conversation flow.');
    }
  }
  if (!orderWords && !current.items.length) return ask('What kind of food would you like, and do you have a budget or delivery-time limit?');
  const budgetMatch = prompt.match(/(?:under|below|less than|within)\s*[₹rs. ]*([\d,]+)/i);
  const explicitBudget = Boolean(budgetMatch);
  const budget = Number(budgetMatch?.[1]?.replaceAll(',', '') ?? user.profile.budget ?? 500);
  const qtyText = prompt.match(/\bfor\s+(two|2|three|3|four|4|\d+)\b/i)?.[1] || prompt.match(/\b(\d+)\s+(?=(?:paneer|biryani|dosa|prawn|chicken|curry|rice|pizza|burger|dessert|item|meal))/i)?.[1];
  const qty = Number(String(qtyText || '1').replace(/two/i, '2').replace(/three/i, '3').replace(/four/i, '4'));
  const spicy = /spicy|hot/i.test(prompt);
  const etaLimit = Number(prompt.match(/\b(?:arrive|delivery|within|in)\s+(\d+)\s*(?:minutes?|mins?)\b/i)?.[1] || 0);
  const city = user.profile.city;
  const words = prompt.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !['order','something','under','that','arrives','minutes','minute','please','vegetarian','without','allergic','allergy','food','lunch','dinner','light','for','two','the','from','want','get','me','i','am','and'].includes(w));
  const menus = new Map();
  const safeMatches = dishes.map((dish) => {
    if (!menus.has(dish.restaurant_id)) menus.set(dish.restaurant_id, new Set(commerce.getMenu(user, dish.restaurant_id).items.map((x) => x.id)));
    return { dish, r: restaurantById.get(dish.restaurant_id) };
  }).filter(({ dish, r }) => menus.get(dish.restaurant_id).has(dish.id) && r.city === city && (!explicitBudget || dish.price * qty <= budget) && (!etaLimit || commerce.deliveryEta(r, user.profile.address, user.profile.city, dish.prep_minutes) <= etaLimit) && (!spicy || dish.spice_level >= 3) && (!/\b(jain)\b/i.test(prompt) || dish.jain_friendly));
  const ranked = safeMatches.map((entry) => ({ ...entry, score: words.reduce((n, w) => n + (entry.dish.name.toLowerCase().includes(w) || entry.r.cuisine.toLowerCase().includes(w) ? 2 : 0), 0) + entry.dish.rating / 10 })).sort((a, b) => b.score - a.score);
  let choice = ranked[0];
  if (!choice) return ask('I could not find a safe match within those limits. Would you like to relax the budget, delivery time, or food preference?', trace);
  const requestedTarget = ['biryani','dosa','prawn','chicken','paneer','curry','rice','pizza','burger','dessert','chinese','noodle','ramen','pasta','soup','salad'].some((w) => prompt.toLowerCase().includes(w));
  if (requestedTarget && choice.score < 2) return ask('I could not find a safe match within those limits. Would you like to relax the budget, delivery time, or food preference?', trace);
  if (!explicitBudget && choice.dish.price * qty > 2000) return ask(`That quantity would total about ₹${choice.dish.price * qty}, above ₹2,000. Would you like to continue with this amount?`, trace);
  if (!explicitBudget && choice.dish.price * qty > budget && !history.budget_ack) {
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_budget_ack: true, pending_request: prompt }; });
    return ask(`That cart is about ₹${choice.dish.price * qty}, above your saved budget of ₹${budget}. Would you like to continue?`, trace);
  }
  if (current.items.length) {
    mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), awaiting_cart_decision: true, pending_request: prompt, active_restaurant_id: current.items[0].dish.restaurant_id }; });
    return ask('Your cart already has items. Should I keep it, or start over with this new request? Reply “yes” to keep it or “no” to clear it.', trace);
  }
  const found = commerce.searchRestaurants(user, { city, limit: 50, max_eta: etaLimit || undefined });
  trace.push({ name: 'search_restaurants', result: { matches: found.length } });
  const added = commerce.addToCart(user, choice.dish.id, qty, explicitBudget ? budget : null);
  trace.push({ name: 'add_to_cart', result: added });
  return previewForChat(user, trace);
}
function previewForChat(user, trace, existingPreview = null) {
  const cart = commerce.viewCart(user);
  const history = readState().chat?.[user.id] || {};
  const budget = Number(user.profile.budget ?? 500);
  if (cart.subtotal > budget && !history.budget_ack) {
    if (existingPreview?.confirmation_id) commerce.discardConfirmation(user, existingPreview.confirmation_id);
    return askBudgetApproval(user, 'preview my cart', cart.subtotal, trace, cart);
  }
  const preview = existingPreview || commerce.previewOrder(user);
  if (!existingPreview) trace.push({ name: 'preview_order', result: preview });
  mutate((s) => { s.chat ||= {}; s.chat[user.id] = { ...(s.chat[user.id] || {}), confirmation_id: preview.confirmation_id, high_value: preview.total > 2000, total: preview.total, high_value_ack: false, budget_ack: preview.total > budget && history.budget_ack === true, awaiting_budget_ack: false, awaiting_cart_decision: false, active_restaurant_id: preview.restaurant.id }; });
  const items = preview.items.map((x) => `${x.quantity} × ${x.dish.name}`).join(', ');
  return { message: `Cart preview: ${items}. Subtotal ₹${preview.subtotal}; estimated delivery ${preview.delivery_eta_minutes} minutes. Reply yes to place the order.`, needs_confirmation: true, cart: preview, tool_calls: trace };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204);
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/health') return send(res, 200, { ok: true, restaurants: restaurants.length, dishes: dishes.length });
    if (url.pathname === '/mcp' && req.method === 'POST') return handleMcp(req, res, await bodyOf(req));
    if (url.pathname === '/mcp' && req.method === 'GET') return send(res, 405, { error: 'Use Streamable HTTP POST for MCP requests' });
    if (url.pathname.startsWith('/api/')) {
      const b = ['POST','PUT','PATCH'].includes(req.method) ? await bodyOf(req) : {};
      if (url.pathname === '/api/eval/token' && req.method === 'POST') {
        if (process.env.ENABLE_EVAL_AUTH !== 'true' && process.env.NODE_ENV === 'production') return send(res, 404, { error: 'Route not found' });
        return send(res, 201, auth.evalToken(b));
      }
      if (url.pathname === '/api/auth/signup' && req.method === 'POST') return send(res, 201, auth.signup(b));
      if (url.pathname === '/api/auth/login' && req.method === 'POST') return send(res, 200, auth.login(b));
      if (url.pathname === '/api/me' && req.method === 'GET') return send(res, 200, publicUser(mustUser(req)));
      if (url.pathname === '/api/me' && req.method === 'PATCH') return send(res, 200, { profile: auth.updateProfile(mustUser(req), b) });
      if (url.pathname === '/api/restaurants' && req.method === 'GET') return send(res, 200, commerce.searchRestaurants(mustUser(req), Object.fromEntries(url.searchParams)));
      if (url.pathname === '/api/suggestions' && req.method === 'GET') return send(res, 200, suggestions.getTimeSuggestions(mustUser(req)));
      let match;
      if (url.pathname === '/api/groups' && req.method === 'POST') return send(res, 201, groups.createGroup(mustUser(req), b.restaurant_id));
      match = url.pathname.match(/^\/api\/groups\/([^/]+)\/join$/);
      if (match && req.method === 'POST') return send(res, 200, groups.joinGroup(mustUser(req), decodeURIComponent(match[1]), b.invite_token));
      match = url.pathname.match(/^\/api\/groups\/([^/]+)$/);
      if (match && req.method === 'GET') return send(res, 200, groups.getGroup(mustUser(req), decodeURIComponent(match[1])));
      match = url.pathname.match(/^\/api\/groups\/([^/]+)\/items$/);
      if (match && req.method === 'POST') return send(res, 200, groups.addGroupItem(mustUser(req), decodeURIComponent(match[1]), b.dish_id, b.quantity ?? 1));
      match = url.pathname.match(/^\/api\/groups\/([^/]+)\/preview$/);
      if (match && req.method === 'POST') return send(res, 200, groups.previewGroupOrder(mustUser(req), decodeURIComponent(match[1])));
      if (url.pathname === '/api/group-orders' && req.method === 'POST') return send(res, 201, groups.placeGroupOrder(mustUser(req), b.confirmation_id, b.confirm_high_value === true));
      match = url.pathname.match(/^\/api\/restaurants\/([^/]+)\/menu$/);
      if (match && req.method === 'GET') return send(res, 200, commerce.getMenu(mustUser(req), match[1], Object.fromEntries(url.searchParams)));
      if (url.pathname === '/api/cart' && req.method === 'GET') return send(res, 200, getCartRoute(mustUser(req)));
      if (url.pathname === '/api/cart/items' && req.method === 'POST') return send(res, 200, commerce.addToCart(mustUser(req), b.dish_id, b.quantity ?? 1));
      if (url.pathname === '/api/orders/preview' && req.method === 'POST') return send(res, 200, commerce.previewOrder(mustUser(req)));
      if (url.pathname === '/api/orders' && req.method === 'POST') return send(res, 201, commerce.placeOrder(mustUser(req), b.confirmation_id, b.confirm_high_value === true, b.confirm_budget === true));
      match = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
      if (match && req.method === 'GET') return send(res, 200, commerce.trackOrder(mustUser(req), match[1]));
      match = url.pathname.match(/^\/api\/orders\/([^/]+)\/stream$/);
      if (match && req.method === 'GET') {
        const user = mustUser(req);
        const orderId = decodeURIComponent(match[1]);
        let current = commerce.trackOrder(user, orderId);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' });
        const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        emit('status', current);
        if (['DELIVERED', 'CANCELLED'].includes(current.status)) { emit('complete', current); return res.end(); }
        const timer = setInterval(() => {
          try {
            const updated = commerce.trackOrder(user, orderId);
            if (updated.status !== current.status) {
              current = updated;
              emit('status', updated);
              if (['DELIVERED', 'CANCELLED'].includes(updated.status)) { emit('complete', updated); clearInterval(timer); res.end(); }
            } else res.write(': order status unchanged\n\n');
          } catch (error) {
            emit('error', { message: error.message || 'Order tracking failed' });
            clearInterval(timer);
            res.end();
          }
        }, Math.max(20, Math.min(1000, commerce.orderLifecycleStepMs / 3)));
        req.on('close', () => clearInterval(timer));
        return;
      }
      match = url.pathname.match(/^\/api\/orders\/([^/]+)$/);
      if (match && req.method === 'DELETE') return send(res, 200, commerce.cancelOrder(mustUser(req), match[1]));
      if (url.pathname === '/api/chat/stream' && req.method === 'POST') {
        const user = mustUser(req);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'Access-Control-Allow-Origin': process.env.CORS_ORIGIN || '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS' });
        const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        emit('status', { message: 'Genie is checking your preferences and the restaurant dataset…' });
        try {
          const result = await chat(user, b.message);
          for (const tool of result.tool_calls || []) emit('tool', { name: tool.name, status: tool.error ? 'blocked' : 'complete' });
          const points = [...String(result.message || '')];
          for (let index = 0; index < points.length; index += 48) {
            emit('delta', { text: points.slice(index, index + 48).join('') });
            await new Promise((resolve) => setTimeout(resolve, 8));
          }
          emit('complete', { needs_confirmation: result.needs_confirmation || false, cart: result.cart || null, menu: result.menu || null, restaurants: result.restaurants || null, order: result.order || null, tool_calls: result.tool_calls || [] });
        } catch (error) {
          emit('error', { message: error.message || 'Request failed' });
        }
        return res.end();
      }
      if (url.pathname === '/api/chat' && req.method === 'POST') return send(res, 200, await chat(mustUser(req), b.message));
      return send(res, 404, { error: 'API route not found' });
    }
    const requested = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.resolve(root, 'public', `.${requested}`);
    if (!file.startsWith(path.resolve(root, 'public') + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
  } catch (error) {
    if (!res.headersSent) send(res, error.status || 400, { error: error.message || 'Request failed' });
    else res.end();
  }
});
server.listen(port, () => console.log(`Twiggy Genie listening on http://localhost:${port}`));
