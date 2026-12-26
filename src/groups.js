import { createHash, randomUUID } from 'node:crypto';
import { dishes, dishById, restaurantById, readState, mutate } from './store.js';
import { isDishAllowed, orderLifecycleStepMs, restaurantIsOpen } from './commerce.js';

const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
function groupOrThrow(state, groupId) {
  const group = state.groups?.[groupId];
  if (!group) throw new Error('Group order not found');
  return group;
}
function requireMember(group, user) {
  const member = group.members[user.id];
  if (!member) throw Object.assign(new Error('Join this group with its invitation link first'), { status: 403 });
  return member;
}
function validInvite(group, inviteToken) {
  return Boolean(inviteToken && group.invite_hash === hash(inviteToken));
}
function publicGroup(group, user) {
  const restaurant = restaurantById.get(group.restaurant_id);
  const members = Object.values(group.members).map((member) => ({
    user_id: member.user_id,
    display_name: member.display_name,
    subtotal: member.items.reduce((sum, line) => sum + dishById.get(line.dish_id).price * line.quantity, 0),
    items: member.items.map((line) => ({ dish: dishById.get(line.dish_id), quantity: line.quantity }))
  }));
  const memberTotal = members.reduce((sum, member) => sum + member.subtotal, 0);
  const dishesForUser = dishes.filter((dish) => dish.restaurant_id === group.restaurant_id && isDishAllowed(dish, user));
  return { id: group.id, restaurant: { id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine, is_open: restaurantIsOpen(restaurant) }, status: group.status, owner: group.owner_user_id === user.id, members, subtotal: memberTotal, menu: dishesForUser };
}
function assertGroupSafe(group, state) {
  const restaurant = restaurantById.get(group.restaurant_id);
  if (!restaurantIsOpen(restaurant)) throw new Error('Restaurant is closed and cannot accept orders');
  const lines = [];
  for (const member of Object.values(group.members)) {
    const currentProfile = state.users[member.user_id]?.profile || member.profile;
    let memberSubtotal = 0;
    for (const line of member.items) {
      const dish = dishById.get(line.dish_id);
      if (!dish || dish.restaurant_id !== group.restaurant_id || !isDishAllowed(dish, { profile: currentProfile })) throw new Error(`${member.display_name}'s group cart conflicts with their current diet or allergens`);
      memberSubtotal += dish.price * line.quantity;
      lines.push({ ...line, dish_name: dish.name, unit_price: dish.price, added_by: member.display_name });
    }
    if (memberSubtotal > currentProfile.budget) throw new Error(`${member.display_name}'s items exceed their saved ₹${currentProfile.budget} budget`);
  }
  if (!lines.length) throw new Error('The group cart is empty');
  return { lines, subtotal: lines.reduce((sum, line) => sum + line.unit_price * line.quantity, 0), restaurant };
}

export function createGroup(user, restaurantId) {
  const restaurant = restaurantById.get(restaurantId);
  if (!restaurant || !restaurantIsOpen(restaurant)) throw new Error('Choose an open restaurant to start a group order');
  const cart = readState().carts[user.id] || { items: [] };
  if (cart.items.some((line) => dishById.get(line.dish_id)?.restaurant_id !== restaurantId)) throw new Error('Your cart must contain items from only this restaurant');
  const id = randomUUID();
  const inviteToken = randomUUID();
  const group = {
    id, invite_hash: hash(inviteToken), owner_user_id: user.id, restaurant_id: restaurantId,
    status: 'OPEN', created_at: new Date().toISOString(), members: {
      [user.id]: { user_id: user.id, display_name: user.profile.name || user.email?.split('@')[0] || 'Host', profile: structuredClone(user.profile), items: cart.items.map((line) => ({ ...line })) }
    }
  };
  mutate((state) => { state.groups ||= {}; state.groups[id] = group; });
  return { group_id: id, invite_token: inviteToken, restaurant: { id: restaurant.id, name: restaurant.name }, status: group.status };
}
export function joinGroup(user, groupId, inviteToken) {
  return mutate((state) => {
    const group = groupOrThrow(state, groupId);
    if (!validInvite(group, inviteToken)) throw Object.assign(new Error('Invitation is invalid'), { status: 403 });
    if (group.status !== 'OPEN') throw new Error('This group order is no longer open');
    const existing = group.members[user.id];
    if (!existing) group.members[user.id] = { user_id: user.id, display_name: user.profile.name || user.email?.split('@')[0] || 'Guest', profile: structuredClone(user.profile), items: [] };
    return publicGroup(group, user);
  });
}
export function getGroup(user, groupId) {
  const group = groupOrThrow(readState(), groupId);
  requireMember(group, user);
  return publicGroup(group, user);
}
export function addGroupItem(user, groupId, dishId, quantity = 1) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new Error('Quantity must be an integer from 1 to 20');
  return mutate((state) => {
    const group = groupOrThrow(state, groupId);
    const member = requireMember(group, user);
    member.profile = structuredClone(user.profile);
    if (group.status !== 'OPEN') throw new Error('This group order is no longer open');
    const dish = dishById.get(dishId);
    if (!dish || dish.restaurant_id !== group.restaurant_id) throw new Error('Choose a dish from this group restaurant');
    if (!isDishAllowed(dish, { profile: member.profile })) throw new Error('This dish conflicts with your diet or allergen profile');
    if (!restaurantIsOpen(restaurantById.get(group.restaurant_id))) throw new Error('Restaurant is closed and cannot accept orders');
    const current = member.items.reduce((sum, line) => sum + dishById.get(line.dish_id).price * line.quantity, 0);
    if (current + dish.price * quantity > member.profile.budget) throw new Error(`This would exceed your saved ₹${member.profile.budget} budget`);
    const line = member.items.find((item) => item.dish_id === dishId);
    if (line) line.quantity += quantity; else member.items.push({ dish_id: dishId, quantity });
    group.updated_at = new Date().toISOString();
    return publicGroup(group, user);
  });
}
export function previewGroupOrder(user, groupId) {
  return mutate((state) => {
    const group = groupOrThrow(state, groupId);
    if (group.owner_user_id !== user.id) throw Object.assign(new Error('Only the group host can preview the combined order'), { status: 403 });
    if (group.status !== 'OPEN') throw new Error('This group order is no longer open');
    const { lines, subtotal, restaurant } = assertGroupSafe(group, state);
    const confirmationId = randomUUID();
    const snapshot = JSON.stringify(Object.values(group.members).map((member) => [member.user_id, member.items.map((item) => [item.dish_id, item.quantity])]).sort((a, b) => a[0].localeCompare(b[0])));
    state.confirmations[confirmationId] = { kind: 'group', group_id: groupId, user_id: user.id, cart_hash: snapshot, total: subtotal, expires_at: Date.now() + 5 * 60_000 };
    return { confirmation_id: confirmationId, expires_in_seconds: 300, requires_explicit_confirmation: true, requires_second_confirmation: subtotal > 2000, restaurant: { id: restaurant.id, name: restaurant.name }, items: lines, subtotal, total: subtotal, currency: 'INR' };
  });
}
export function placeGroupOrder(user, confirmationId, confirmHighValue = false) {
  return mutate((state) => {
    if (user.email && (!user.profile.name || !user.profile.phone || !user.profile.address?.label)) throw new Error('Add your name, phone number, and delivery address in your profile before placing this group order');
    const confirmation = state.confirmations[confirmationId];
    if (!confirmation || confirmation.kind !== 'group' || confirmation.user_id !== user.id || confirmation.expires_at < Date.now()) throw new Error('Group confirmation is missing, expired, or belongs to another user; preview again');
    const group = groupOrThrow(state, confirmation.group_id);
    if (group.owner_user_id !== user.id || group.status !== 'OPEN') throw new Error('Only the host can place an open group order');
    const snapshot = JSON.stringify(Object.values(group.members).map((member) => [member.user_id, member.items.map((item) => [item.dish_id, item.quantity])]).sort((a, b) => a[0].localeCompare(b[0])));
    if (snapshot !== confirmation.cart_hash) throw new Error('Group cart changed after preview; preview again');
    const { lines, subtotal, restaurant } = assertGroupSafe(group, state);
    if (subtotal > 2000 && !confirmHighValue) throw new Error('Group order exceeds ₹2,000; ask the host to confirm the amount, then call again with confirm_high_value=true');
    const id = `O-${randomUUID()}`;
    const order = { id, user_id: user.id, status: 'PLACED', restaurant_id: restaurant.id, items: lines, total: subtotal, created_at: new Date().toISOString(), next_status_at: Date.now() + orderLifecycleStepMs };
    state.orders[id] = order;
    group.status = 'PLACED'; group.order_id = id;
    delete state.confirmations[confirmationId];
    return { ...order, user_id: undefined, next_status_at: undefined };
  });
}
