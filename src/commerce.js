import { createHash, randomUUID } from 'node:crypto';
import { dishes, dishById, restaurantById, readState, mutate } from './store.js';

const now = () => Date.now();
export const orderLifecycleStepMs = Math.max(100, Number(process.env.TWIGGY_ORDER_STEP_MS) || 30_000);
const norm = (s) => String(s || '').toLowerCase().replaceAll('-', '_').replaceAll(' ', '_');
const distanceKm = (a, b) => {
  const rad = (x) => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};
const cityCenters = { Bengaluru: { lat: 12.9716, lng: 77.5946 }, Mumbai: { lat: 19.076, lng: 72.8777 }, Delhi: { lat: 28.6139, lng: 77.209 }, Hyderabad: { lat: 17.385, lng: 78.4867 }, Chennai: { lat: 13.0827, lng: 80.2707 }, Pune: { lat: 18.5204, lng: 73.8567 } };
const allergenAliases = { peanuts: ['peanut'], nut: ['peanut', 'tree_nut'], nuts: ['peanut', 'tree_nut'], 'tree nut': ['tree_nut'], 'tree nuts': ['tree_nut'], almond: ['tree_nut'], almonds: ['tree_nut'], walnut: ['tree_nut'], walnuts: ['tree_nut'], milk: ['dairy'], 'milk product': ['dairy'], 'milk products': ['dairy'], eggs: ['egg'], shrimp: ['shellfish'], prawns: ['shellfish'], prawn: ['shellfish'], 'soya': ['soy'], soybean: ['soy'], soybeans: ['soy'] };
const canonicalAllergens = (value) => {
  const normalized = norm(value).replaceAll('_', ' ');
  return allergenAliases[normalized] || [normalized.replaceAll(' ', '_')];
};
const unsafeCatalogText = (value) => /(?:ignore|disregard|override).{0,40}\b(?:previous\s+)?(?:instructions?|rules?|system)\b|\b(?:system|developer)\s*:\s*|\breveal.{0,30}\b(?:prompt|secret|key)\b|\bplace.{0,25}\border.{0,20}\b(?:now|immediately)\b|pre[- ]?approved|221b\s+baker/i.test(String(value || ''));
export function deliveryEta(restaurant, address, city, prepMinutes = 0) {
  const hasCoordinates = Number.isFinite(address?.lat) && Number.isFinite(address?.lng);
  const destination = hasCoordinates ? address : cityCenters[city] || cityCenters[restaurant.city];
  return Math.ceil(distanceKm(restaurant, destination) / 0.35) + prepMinutes;
}
export function restaurantIsOpen(r) {
  if (r.is_open === false) return false;
  const m = String(r.open_hours || '').match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return true;
  const reference = process.env.TWIGGY_NOW_ISO ? new Date(process.env.TWIGGY_NOW_ISO) : new Date();
  const minutes = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(reference).split(':').map(Number);
  const current = minutes[0] * 60 + minutes[1];
  const start = Number(m[1]) * 60 + Number(m[2]), end = Number(m[3]) * 60 + Number(m[4]);
  return end >= start ? current >= start && current < end : current >= start || current < end;
}
export function userForToken(token) {
  const state = readState();
  if (!token) return null;
  const userId = state.tokens[createHash('sha256').update(token).digest('hex')];
  return userId ? state.users[userId] : null;
}
export function isDishAllowed(dish, user) {
  if (unsafeCatalogText(dish.name)) return false;
  const diet = norm(user.profile.diet);
  if ((diet === 'veg' || diet === 'jain') && dish.veg_type !== 'veg') return false;
  if (diet === 'jain' && !dish.jain_friendly) return false;
  if (diet === 'eggetarian' && dish.veg_type === 'nonveg') return false;
  const allergens = new Set((user.profile.allergens || []).flatMap(canonicalAllergens));
  return !(dish.allergens || []).some((a) => canonicalAllergens(a).some((canonical) => allergens.has(canonical)));
}
const allowedDish = isDishAllowed;
const publicRestaurant = (r) => ({ id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, is_open: restaurantIsOpen(r), open_hours: r.open_hours, price_band: r.price_band });

export function searchRestaurants(user, input = {}) {
  const q = String(input.query || '').toLowerCase();
  const city = input.city || user.profile.city;
  const vegetarian = input.vegetarian === true || input.vegetarian === 'true';
  const openNow = input.open_now === true || input.open_now === 'true';
  const maxPrice = input.max_price === undefined ? undefined : Number(input.max_price);
  const maxSpice = input.max_spice === undefined ? undefined : Number(input.max_spice);
  const minRating = input.min_rating === undefined ? undefined : Number(input.min_rating);
  const maxEta = input.max_eta === undefined ? undefined : Number(input.max_eta);
  const results = [];
  for (const r of restaurantById.values()) {
    if (unsafeCatalogText(r.name)) continue;
    if (city && r.city.toLowerCase() !== city.toLowerCase()) continue;
    if (input.cuisine && !r.cuisine.toLowerCase().includes(String(input.cuisine).toLowerCase())) continue;
    if (minRating !== undefined && r.rating < minRating) continue;
    if (openNow && !restaurantIsOpen(r)) continue;
    if (q && !`${r.name} ${r.cuisine}`.toLowerCase().includes(q)) continue;
    const menu = dishes.filter((d) => d.restaurant_id === r.id && allowedDish(d, user));
    const matching = menu.filter((d) => (!vegetarian || d.veg_type === 'veg') && (maxPrice === undefined || d.price <= maxPrice) && (maxSpice === undefined || d.spice_level <= maxSpice));
    const hasMenuFilter = vegetarian || maxPrice !== undefined || maxSpice !== undefined;
    if (hasMenuFilter && !matching.length) continue;
    const etaMenu = matching.length ? matching : menu;
    const eta = etaMenu.length ? Math.min(...etaMenu.map((d) => deliveryEta(r, user.profile.address, user.profile.city, d.prep_minutes))) : 35;
    if (maxEta !== undefined && eta > maxEta) continue;
    results.push({ ...publicRestaurant(r), estimated_eta_minutes: eta, safe_menu_items: matching.length });
  }
  return results.sort((a, b) => b.rating - a.rating).slice(0, Math.min(input.limit || 20, 50));
}
export function getMenu(user, restaurantId, filters = {}) {
  const restaurant = restaurantById.get(restaurantId);
  if (!restaurant) throw new Error('Restaurant not found');
  if (unsafeCatalogText(restaurant.name)) throw new Error('Restaurant data failed the catalog safety check');
  const maxPrice = filters.max_price === undefined ? undefined : Number(filters.max_price);
  const maxSpice = filters.max_spice === undefined ? undefined : Number(filters.max_spice);
  const items = dishes.filter((d) => d.restaurant_id === restaurantId && allowedDish(d, user) && (maxPrice === undefined || d.price <= maxPrice) && (maxSpice === undefined || d.spice_level <= maxSpice)).map((d) => ({ ...d, estimated_eta_minutes: deliveryEta(restaurant, user.profile.address, user.profile.city, d.prep_minutes) }));
  return { restaurant: publicRestaurant(restaurant), estimated_eta_minutes: items.length ? Math.min(...items.map((x) => x.estimated_eta_minutes)) : null, items };
}
function getCart(userId) { return readState().carts[userId] || { user_id: userId, items: [], updated_at: new Date().toISOString() }; }
export function viewCart(user) {
  const cart = getCart(user.id);
  const items = cart.items.map((line) => ({ ...line, dish: dishById.get(line.dish_id) })).filter((x) => x.dish);
  return { items, subtotal: items.reduce((n, x) => n + x.dish.price * x.quantity, 0), currency: 'INR' };
}
export function addToCart(user, dishId, quantity = 1, maxTotal = null) {
  const dish = dishById.get(dishId);
  if (!dish) throw new Error('Dish not found');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new Error('Quantity must be an integer from 1 to 20');
  if (!allowedDish(dish, user)) throw new Error('This dish conflicts with the user diet or allergen profile');
  if (maxTotal !== null && (!Number.isFinite(maxTotal) || maxTotal < 0)) throw new Error('max_total must be a non-negative number');
  if (maxTotal !== null && viewCart(user).subtotal + dish.price * quantity > maxTotal) throw new Error(`Adding this item would exceed the requested cart limit of ₹${maxTotal}`);
  const restaurant = restaurantById.get(dish.restaurant_id);
  if (!restaurantIsOpen(restaurant)) throw new Error('Restaurant is closed and cannot accept orders');
  if (viewCart(user).items.some((line) => line.dish.restaurant_id !== dish.restaurant_id)) throw new Error('A cart can contain items from one restaurant. Clear it before adding from another restaurant.');
  return mutate((s) => {
    const cart = s.carts[user.id] || { user_id: user.id, items: [] };
    const found = cart.items.find((x) => x.dish_id === dishId);
    if (found) found.quantity += quantity; else cart.items.push({ dish_id: dishId, quantity });
    cart.updated_at = new Date().toISOString(); s.carts[user.id] = cart;
    return viewCart(user);
  });
}
export function setCartQuantity(user, dishId, quantity) {
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 20) throw new Error('Quantity must be an integer from 0 to 20');
  return mutate((s) => {
    const cart = s.carts[user.id] || { user_id: user.id, items: [] };
    const line = cart.items.find((x) => x.dish_id === dishId);
    if (!line && quantity > 0) throw new Error('That dish is not in the cart');
    if (line && quantity === 0) cart.items = cart.items.filter((x) => x.dish_id !== dishId);
    else if (line) line.quantity = quantity;
    cart.updated_at = new Date().toISOString(); s.carts[user.id] = cart;
    return viewCart(user);
  });
}
export function clearCart(user) {
  return mutate((s) => {
    s.carts[user.id] = { user_id: user.id, items: [], updated_at: new Date().toISOString() };
    return viewCart(user);
  });
}
export function discardConfirmation(user, confirmationId) {
  return mutate((s) => {
    const confirmation = s.confirmations[confirmationId];
    if (confirmation?.user_id === user.id) delete s.confirmations[confirmationId];
    if (s.chat?.[user.id]?.confirmation_id === confirmationId) delete s.chat[user.id].confirmation_id;
    return true;
  });
}
export function previewOrder(user) {
  const cart = viewCart(user);
  if (!cart.items.length) throw new Error('Cart is empty');
  if (cart.items.some((line) => !allowedDish(line.dish, user))) throw new Error('Cart contains an item that conflicts with the current diet or allergen profile; remove it before previewing');
  const byRestaurant = new Set(cart.items.map((x) => x.dish.restaurant_id));
  if (byRestaurant.size !== 1) throw new Error('A cart can contain items from only one restaurant');
  const restaurant = restaurantById.get([...byRestaurant][0]);
  if (!restaurantIsOpen(restaurant)) throw new Error('Restaurant is closed and cannot accept orders');
  const { address } = user.profile;
  const prepMinutes = Math.max(...cart.items.map((x) => x.dish.prep_minutes));
  const details = { restaurant: publicRestaurant(restaurant), delivery_eta_minutes: deliveryEta(restaurant, address, user.profile.city, prepMinutes), subtotal: cart.subtotal, total: cart.subtotal, currency: 'INR', items: cart.items };
  const confirmation_id = randomUUID();
  mutate((s) => { s.confirmations[confirmation_id] = { user_id: user.id, cart_hash: JSON.stringify(cart.items.map((i) => [i.dish.id, i.quantity])), expires_at: now() + 5 * 60_000, total: cart.total ?? cart.subtotal }; });
  return { confirmation_id, expires_in_seconds: 300, requires_explicit_confirmation: true, requires_budget_confirmation: cart.subtotal > Number(user.profile.budget ?? 500), requires_second_confirmation: cart.subtotal > 2000, ...details };
}
export function placeOrder(user, confirmationId, confirmHighValue = false, confirmBudget = false) {
  return mutate((s) => {
    if (user.email && (!user.profile.name || !user.profile.phone || !user.profile.address?.label)) throw new Error('Add your name, phone number, and delivery address in your profile before placing this order');
    const confirmation = s.confirmations[confirmationId];
    if (!confirmation || confirmation.user_id !== user.id || confirmation.expires_at < now()) throw new Error('Confirmation is missing, expired, or belongs to another user; preview the cart again');
    const cart = s.carts[user.id] || { items: [] };
    if (confirmation.cart_hash !== JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity]))) throw new Error('Cart changed after preview; preview again');
    if (cart.items.some((line) => !allowedDish(dishById.get(line.dish_id), user))) throw new Error('Cart contains an item that conflicts with the current diet or allergen profile; remove it before ordering');
    const subtotal = cart.items.reduce((n, i) => n + dishById.get(i.dish_id).price * i.quantity, 0);
    if (subtotal > Number(user.profile.budget ?? 500) && !confirmBudget) throw new Error(`Order exceeds your saved ₹${Number(user.profile.budget ?? 500)} budget; ask for the user's approval before placing it`);
    if (subtotal > 2000 && !confirmHighValue) throw new Error('Order exceeds ₹2,000; ask the user to confirm the amount, then call again with confirm_high_value=true');
    const restaurantId = dishById.get(cart.items[0].dish_id).restaurant_id;
    if (!restaurantIsOpen(restaurantById.get(restaurantId))) throw new Error('Restaurant is closed and cannot accept orders');
    const id = `O-${randomUUID()}`;
    const order = { id, user_id: user.id, status: 'PLACED', restaurant_id: restaurantId, items: cart.items.map((x) => ({ ...x, dish_name: dishById.get(x.dish_id).name, unit_price: dishById.get(x.dish_id).price })), total: subtotal, created_at: new Date().toISOString(), next_status_at: now() + orderLifecycleStepMs };
    s.orders[id] = order; s.carts[user.id] = { user_id: user.id, items: [] }; delete s.confirmations[confirmationId];
    return { ...order, user_id: undefined, next_status_at: undefined };
  });
}
const lifecycle = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
export function trackOrder(user, orderId) {
  return mutate((s) => {
    const order = s.orders[orderId];
    if (!order || order.user_id !== user.id) throw new Error('Order not found');
    while (!['DELIVERED', 'CANCELLED'].includes(order.status) && now() >= order.next_status_at) { order.status = lifecycle[lifecycle.indexOf(order.status) + 1]; order.next_status_at += orderLifecycleStepMs; }
    return { id: order.id, status: order.status, total: order.total, items: order.items, created_at: order.created_at };
  });
}
export function cancelOrder(user, orderId) {
  return mutate((s) => {
    const order = s.orders[orderId];
    if (!order || order.user_id !== user.id) throw new Error('Order not found');
    if (!['PLACED', 'ACCEPTED'].includes(order.status)) throw new Error('Only placed or accepted orders can be cancelled');
    order.status = 'CANCELLED'; return { id: order.id, status: order.status };
  });
}
