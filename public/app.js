let token = localStorage.getItem('twiggy_token');
let voiceRepliesEnabled = false;
let recognition = null;
let activeGroupId = null;
let pendingGroupConfirmation = null;
let savedBudget = 500;
let featuredRestaurants = [];
const $ = (id) => document.getElementById(id);

async function api(route, options = {}) {
  const response = await fetch(route, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function bubble(text, who = 'genie', trace = [], menu = null, restaurants = null, order = null, existing = null) {
  const el = existing || document.createElement('div');
  if (!existing) el.className = `bubble ${who}`;
  if (who !== 'genie') {
    el.textContent = text;
    $('messages').append(el);
    $('messages').scrollTop = $('messages').scrollHeight;
    return;
  }

  let content;
  let body;
  if (existing) {
    content = el.lastElementChild;
    body = content.querySelector('.bubble-copy');
    body.textContent = text;
    content.querySelectorAll('.restaurant-list, .menu-list, .trace').forEach((extra) => extra.remove());
  } else {
    content = document.createElement('div');
    body = document.createElement('div');
    body.className = 'bubble-copy';
    body.textContent = text;
    content.append(body);
    el.append(content);
  }

  if (restaurants?.length) {
    const list = document.createElement('div');
    list.className = 'restaurant-list';
    for (const restaurant of restaurants) {
      const card = document.createElement('div');
      card.className = 'restaurant-row';
      const details = document.createElement('div');
      const name = document.createElement('b');
      name.textContent = restaurant.name;
      const meta = document.createElement('small');
      meta.textContent = `${restaurant.cuisine} · ★ ${Number(restaurant.rating).toFixed(1)} · about ${restaurant.estimated_eta_minutes} min`;
      details.append(name, meta);
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = 'View menu';
      open.addEventListener('click', () => sendMessage(`show menu at ${restaurant.name}`));
      card.append(details, open);
      list.append(card);
    }
    content.append(list);
  }

  if (menu?.items?.length) {
    const list = document.createElement('div');
    list.className = 'menu-list';
    for (const item of menu.items) {
      const row = document.createElement('div');
      row.className = 'menu-row';
      const details = document.createElement('div');
      const name = document.createElement('b');
      name.textContent = item.name;
      const meta = document.createElement('small');
      meta.textContent = `${item.veg_type === 'veg' ? 'Veg' : 'Non-veg'} · spice ${item.spice_level}/5 · ${item.estimated_eta_minutes} min`;
      const price = document.createElement('span');
      price.textContent = `₹${item.price}`;
      const add = document.createElement('button');
      add.type = 'button';
      add.textContent = 'Add';
      add.addEventListener('click', () => sendMessage(`add ${item.name}`));
      details.append(name, meta);
      row.append(details, price, add);
      list.append(row);
    }
    content.append(list);
  }

  if (trace.length) {
    const panel = document.createElement('div');
    panel.className = 'trace';
    panel.textContent = `Tool activity · ${trace.map((item) => item.name).join(' → ')}`;
    content.append(panel);
  }
  if (order?.id) {
    const panel = document.createElement('div');
    panel.className = 'order-tracking';
    const label = document.createElement('span');
    label.textContent = `Order ${order.id}`;
    const status = document.createElement('b');
    status.textContent = order.status;
    panel.append(label, status);
    content.append(panel);
    watchOrder(order.id, status);
  }
  if (!existing) $('messages').append(el);
  $('messages').scrollTop = $('messages').scrollHeight;
  return el;
}

function renderRestaurants(restaurants, title = 'Good things, nearby', subtitle = 'A few favourites picked for your city and preferences.') {
  const grid = $('discoveryGrid');
  grid.replaceChildren();
  $('menuBoard').hidden = true;
  grid.hidden = false;
  $('showRestaurants').hidden = true;
  $('discoveryTitle').textContent = title;
  $('discoverySubtitle').textContent = subtitle;
  const list = Array.isArray(restaurants) ? restaurants : [];
  $('emptyDiscovery').hidden = list.length > 0;
  if (!list.length) return;
  list.forEach((restaurant, index) => {
    const card = document.createElement('article');
    card.className = 'restaurant-card';
    const art = document.createElement('div');
    art.className = `restaurant-art art-${(index % 6) + 1}`;
    const letter = document.createElement('span');
    letter.className = 'art-letter';
    letter.textContent = String(restaurant.name || 'T').trim().charAt(0).toUpperCase();
    const rating = document.createElement('span');
    rating.className = 'restaurant-rating';
    rating.textContent = `★ ${Number(restaurant.rating || 0).toFixed(1)}`;
    art.append(letter, rating);
    const info = document.createElement('div');
    info.className = 'restaurant-info';
    const name = document.createElement('div');
    name.className = 'restaurant-name';
    name.textContent = restaurant.name;
    const meta = document.createElement('div');
    meta.className = 'restaurant-meta';
    meta.textContent = `${restaurant.cuisine || 'Restaurant'}${restaurant.featured_items?.length ? ` · ${restaurant.featured_items.map((item) => item.name).join(', ')}` : ''}`;
    const bottom = document.createElement('div');
    bottom.className = 'restaurant-bottom';
    const eta = document.createElement('span');
    eta.className = 'restaurant-eta';
    eta.textContent = `About ${restaurant.estimated_eta_minutes || 35} min`;
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'restaurant-open';
    open.textContent = 'See menu →';
    open.addEventListener('click', () => sendMessage(`show menu at ${restaurant.name}`));
    bottom.append(eta, open);
    info.append(name, meta, bottom);
    card.append(art, info);
    grid.append(card);
  });
  $('emptyDiscovery').hidden = true;
}

function renderMenu(menu) {
  if (!menu?.restaurant || !Array.isArray(menu.items)) return;
  $('discoveryGrid').hidden = true;
  $('emptyDiscovery').hidden = true;
  $('menuBoard').hidden = false;
  $('showRestaurants').hidden = false;
  $('discoveryTitle').textContent = 'Take a look around';
  $('discoverySubtitle').textContent = 'Choose something that sounds right. Genie will check your cart and preferences.';
  $('menuRestaurantName').textContent = menu.restaurant.name;
  $('menuRestaurantMeta').textContent = `${menu.restaurant.cuisine} · ${menu.restaurant.is_open ? 'Open now' : 'Closed'} · about ${menu.estimated_eta_minutes || 35} min delivery`;
  $('menuRestaurantRating').textContent = `★ ${Number(menu.restaurant.rating || 0).toFixed(1)}`;
  const host = $('menuItems');
  host.replaceChildren();
  if (!menu.items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-discovery';
    empty.textContent = 'No dishes match your saved preferences at the moment.';
    host.append(empty);
  }
  for (const item of menu.items) {
    const card = document.createElement('article');
    card.className = 'dish-card';
    const details = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'dish-name';
    name.textContent = item.name;
    const meta = document.createElement('div');
    meta.className = 'dish-meta';
    meta.textContent = `${item.veg_type === 'veg' ? 'Veg' : 'Non-veg'} · spice ${item.spice_level}/5 · ${item.estimated_eta_minutes || menu.estimated_eta_minutes || 35} min`;
    details.append(name, meta);
    const price = document.createElement('span');
    price.className = 'dish-price';
    price.textContent = `₹${item.price}`;
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'dish-add';
    add.textContent = '+ Add to bag';
    add.addEventListener('click', () => sendMessage(`add ${item.name}`));
    card.append(details, price, add);
    host.append(card);
  }
  $('menuBoard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function watchOrder(orderId, statusElement) {
  try {
    const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/stream`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok || !response.body) throw new Error('Tracking unavailable');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = raw.match(/^event:\s*(.+)$/m)?.[1];
        const data = raw.match(/^data:\s*(.+)$/m)?.[1];
        if (!event || !data) continue;
        const payload = JSON.parse(data);
        if (event === 'status') statusElement.textContent = payload.status;
        if (event === 'error') statusElement.textContent = 'Tracking unavailable';
      }
    }
  } catch { statusElement.textContent = 'Tracking unavailable'; }
}

function drawCart(cart) {
  $('cartCount').textContent = cart.items.length;
  $('subtotal').textContent = `₹${cart.subtotal}`;
  const left = Math.max(0, savedBudget - cart.subtotal);
  $('budgetStatus').textContent = cart.subtotal > savedBudget
    ? `₹${cart.subtotal - savedBudget} above your ₹${savedBudget} maximum. Genie will ask before continuing.`
    : cart.subtotal
      ? `₹${left} left under your ₹${savedBudget} maximum.`
      : `₹${savedBudget} maximum per order. Spending less is fine.`;
  $('budgetMeter').style.width = `${savedBudget > 0 ? Math.min(100, (cart.subtotal / savedBudget) * 100) : (cart.subtotal ? 100 : 0)}%`;
  $('budgetMeter').classList.toggle('over-budget', cart.subtotal > savedBudget);
  const host = $('cartItems');
  host.replaceChildren();
  if (!cart.items.length) {
    host.className = 'cart-empty';
    host.textContent = 'Your next good meal goes here.';
    return;
  }
  host.className = '';
  for (const item of cart.items) {
    const line = document.createElement('div');
    line.className = 'cart-line';
    const label = document.createElement('div');
    label.textContent = item.dish.name;
    const qty = document.createElement('small');
    qty.textContent = `Qty ${item.quantity}`;
    label.append(qty);
    const price = document.createElement('b');
    price.textContent = `₹${item.dish.price * item.quantity}`;
    const controls = document.createElement('div');
    controls.className = 'cart-controls';
    const decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.textContent = '−';
    decrease.setAttribute('aria-label', `Remove one ${item.dish.name}`);
    decrease.addEventListener('click', () => sendMessage(item.quantity === 1 ? `remove ${item.dish.name}` : `set ${item.dish.name} to ${item.quantity - 1}`));
    const quantity = document.createElement('span');
    quantity.textContent = item.quantity;
    const increase = document.createElement('button');
    increase.type = 'button';
    increase.textContent = '+';
    increase.setAttribute('aria-label', `Add one ${item.dish.name}`);
    increase.addEventListener('click', () => sendMessage(`set ${item.dish.name} to ${item.quantity + 1}`));
    controls.append(decrease, quantity, increase);
    line.append(label, price, controls);
    host.append(line);
  }
}

async function loadCuisineChoices() {
  const [result, restaurantResult] = await Promise.all([api('/api/suggestions'), api('/api/restaurants?limit=50&open_now=true')]);
  $('suggestionHeading').textContent = `${result.label} · ${result.city} · from your menu dataset`;
  const host = $('suggestions');
  host.replaceChildren();
  for (const restaurant of result.suggestions) {
    for (const item of restaurant.featured_items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${item.name} · ${restaurant.name}`;
      button.title = `${restaurant.cuisine} · rated ${Number(restaurant.rating).toFixed(1)} · ₹${item.price}`;
      button.addEventListener('click', () => sendMessage(`show menu at ${restaurant.name}`));
      host.append(button);
    }
  }
  const cuisines = [...new Set((restaurantResult || []).map((restaurant) => restaurant.cuisine).filter(Boolean))].sort();
  const cuisineHost = $('quickCuisines');
  cuisineHost.replaceChildren();
  const icons = ['✳', '◒', '✺', '◉', '✿', '◌', '❋', '✣'];
  cuisines.forEach((cuisine, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cuisine-chip';
    const icon = document.createElement('span');
    icon.className = 'cuisine-icon';
    icon.textContent = icons[index % icons.length];
    const label = document.createElement('span');
    label.textContent = cuisine;
    button.append(icon, label);
    button.addEventListener('click', () => sendMessage(cuisine));
    cuisineHost.append(button);
  });
  featuredRestaurants = restaurantResult || [];
  renderRestaurants(featuredRestaurants, `Good things in ${result.city}`, 'Open now · Rated restaurants and delivery estimates from your menu dataset.');
}

async function filterRestaurants(filter = 'all') {
  const budget = Math.max(0, Number($('budget').value) || savedBudget);
  const params = new URLSearchParams({ limit: '50', open_now: 'true' });
  if (filter === 'rated') params.set('min_rating', '4.2');
  if (filter === 'fast') params.set('max_eta', '30');
  if (filter === 'budget') params.set('max_price', String(budget));
  document.querySelectorAll('.filter-button').forEach((button) => button.classList.toggle('active', button.dataset.filter === filter));
  const restaurants = await api(`/api/restaurants?${params}`);
  featuredRestaurants = restaurants;
  const labels = { all: 'Open restaurants nearby', rated: 'Top rated nearby', fast: 'Arriving in about 30 minutes', budget: `Dishes under ₹${budget}` };
  renderRestaurants(restaurants, labels[filter] || labels.all, 'Choose a restaurant to see its menu. Ratings and delivery estimates come from the supplied dataset.');
}

async function refresh() {
  const user = await api('/api/me');
  $('profileName').value = user.profile.name || '';
  $('profilePhone').value = user.profile.phone || '';
  $('diet').value = user.profile.diet;
  $('city').value = user.profile.city;
  savedBudget = Number(user.profile.budget ?? 500);
  $('budget').value = savedBudget;
  $('address').value = user.profile.address?.label || '';
  $('allergens').value = (user.profile.allergens || []).join(', ');
  $('account').textContent = user.profile.city;
  $('profileLabel').textContent = user.profile.name || 'My profile';
  $('profileInitial').textContent = (user.profile.name || 'A').trim().charAt(0).toUpperCase();
  drawCart(await api('/api/cart'));
  await loadCuisineChoices();
  if (!user.profile.name || !user.profile.phone || !user.profile.address?.label) {
    bubble('You can browse restaurants now. Add your name, phone number and delivery address from My profile before placing an order.');
  }
  await loadGroupFromInvite();
}

async function showGroup(group) {
  activeGroupId = group.id;
  $('groupCreate').hidden = true;
  $('groupStatus').textContent = `${group.restaurant.name} · ₹${group.subtotal} shared subtotal · ${group.members.length} participant(s)`;
  const host = $('groupPanel');
  host.replaceChildren();
  const memberList = document.createElement('div');
  memberList.className = 'group-members';
  for (const member of group.members) {
    const row = document.createElement('div');
    row.textContent = `${member.display_name}: ${member.items.map((line) => `${line.quantity} × ${line.dish.name}`).join(', ') || 'no items'} · ₹${member.subtotal}`;
    memberList.append(row);
  }
  host.append(memberList);
  const menu = document.createElement('div');
  menu.className = 'group-menu';
  for (const item of group.menu.slice(0, 20)) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = `${item.name} · ₹${item.price}`;
    const add = document.createElement('button');
    add.type = 'button'; add.textContent = 'Add';
    add.addEventListener('click', async () => {
      try { await api(`/api/groups/${encodeURIComponent(group.id)}/items`, { method: 'POST', body: JSON.stringify({ dish_id: item.id }) }); showGroup(await api(`/api/groups/${encodeURIComponent(group.id)}`)); }
      catch (error) { bubble(error.message); }
    });
    row.append(label, add); menu.append(row);
  }
  host.append(menu);
  if (group.owner && group.status === 'OPEN') {
    const preview = document.createElement('button');
    preview.className = 'save'; preview.type = 'button'; preview.textContent = 'Preview combined order';
    preview.addEventListener('click', async () => {
      try {
        const result = await api(`/api/groups/${encodeURIComponent(group.id)}/preview`, { method: 'POST', body: '{}' });
        pendingGroupConfirmation = { id: result.confirmation_id, highValue: result.requires_second_confirmation, amount: result.total, stage: 0 };
        bubble(`Group cart preview: ${result.items.map((line) => `${line.quantity} × ${line.dish_name} (added by ${line.added_by})`).join(', ')}. Total ₹${result.total}. Reply yes to place this group order.`);
      } catch (error) { bubble(error.message); }
    });
    host.append(preview);
  }
}

async function loadGroupFromInvite() {
  const params = new URLSearchParams(location.search);
  const groupId = params.get('group');
  const inviteToken = params.get('invite');
  if (!groupId || !inviteToken) return;
  try {
    const group = await api(`/api/groups/${encodeURIComponent(groupId)}/join`, { method: 'POST', body: JSON.stringify({ invite_token: inviteToken }) });
    await showGroup(group);
    history.replaceState(null, '', location.pathname);
    bubble(`You joined ${group.restaurant.name}'s group order. Add your dishes below; your diet, allergens, and budget are checked separately.`);
  } catch (error) { $('groupStatus').textContent = error.message; }
}

async function start() {
  if (!token) { location.replace('/login.html'); return; }
  try { await refresh(); }
  catch { localStorage.removeItem('twiggy_token'); token = null; location.replace('/login.html'); }
}

$('saveProfile').addEventListener('click', async () => {
  if (!$('profileName').reportValidity() || !$('profilePhone').reportValidity() || !$('address').reportValidity()) return;
  try {
    await api('/api/me', { method: 'PATCH', body: JSON.stringify({ name: $('profileName').value.trim(), phone: $('profilePhone').value.trim(), diet: $('diet').value, city: $('city').value, budget: Number($('budget').value), address: $('address').value.trim() ? { label: $('address').value.trim() } : null, allergens: $('allergens').value.split(',').map((value) => value.trim()).filter(Boolean) }) });
    await refresh();
    profileDialog.close();
    bubble('Preferences saved. I’ll use these for every recommendation.');
  } catch (error) { bubble(error.message); }
});

async function sendMessage(text) {
  if (!token) { dialog.showModal(); return; }
  bubble(text, 'user');
  $('message').value = '';
  if (pendingGroupConfirmation && /^(yes|haan|haanji)$/i.test(text.trim())) {
    const pending = pendingGroupConfirmation;
    if (pending.highValue && pending.stage === 0) {
      pending.stage = 1;
      bubble(`This group order is ₹${pending.amount}, above ₹2,000. Reply yes once more to confirm this amount.`);
      return;
    }
    pendingGroupConfirmation = null;
    try {
      const order = await api('/api/group-orders', { method: 'POST', body: JSON.stringify({ confirmation_id: pending.id, confirm_high_value: pending.highValue }) });
      bubble(`Group order placed. Order ID ${order.id}; status ${order.status}.`, 'genie', [], null, null, order);
      if (activeGroupId) showGroup(await api(`/api/groups/${encodeURIComponent(activeGroupId)}`));
    } catch (error) { bubble(error.message); }
    return;
  }
  if (pendingGroupConfirmation && /^(no|nahi|nahin)$/i.test(text.trim())) {
    pendingGroupConfirmation = null;
    bubble('Okay, I will not place the group order. The group cart is still available to edit.');
    return;
  }
  document.querySelectorAll('.search-bar button[type="submit"], .chat-composer button[type="submit"]').forEach((button) => { button.disabled = true; });
  const pending = bubble('Genie is checking your preferences and the restaurant dataset…');
  try {
    const response = await fetch('/api/chat/stream', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ message: text }) });
    if (!response.ok || !response.body) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || 'Chat stream failed');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let streamedText = '';
    let result = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = raw.match(/^event:\s*(.+)$/m)?.[1];
        const data = raw.match(/^data:\s*(.+)$/m)?.[1];
        if (!event || !data) continue;
        const payload = JSON.parse(data);
        if (event === 'status') pending.querySelector('.bubble-copy').textContent = payload.message;
        if (event === 'delta') {
          streamedText += payload.text;
          pending.querySelector('.bubble-copy').textContent = streamedText;
        }
        if (event === 'error') throw new Error(payload.message);
        if (event === 'complete') result = { ...payload, message: streamedText };
      }
    }
    if (!result) throw new Error('Chat stream ended without a final result');
    bubble(result.message, 'genie', result.tool_calls, null, null, result.order, pending);
    if (result.menu) renderMenu(result.menu);
    else if (result.restaurants) {
      featuredRestaurants = result.restaurants;
      renderRestaurants(result.restaurants, 'Restaurants for your craving', 'Choose one to open its menu. Ratings and delivery estimates come from the supplied dataset.');
    }
    if (voiceRepliesEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const spoken = new SpeechSynthesisUtterance(result.message);
      spoken.lang = 'en-IN';
      window.speechSynthesis.speak(spoken);
    }
    drawCart(result.cart || await api('/api/cart'));
  } catch (error) { pending.querySelector('.bubble-copy').textContent = error.message; }
  finally { document.querySelectorAll('.search-bar button[type="submit"], .chat-composer button[type="submit"]').forEach((button) => { button.disabled = false; }); $('chatMessage').focus(); }
}

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if ($('message').value.trim()) sendMessage($('message').value.trim());
});
$('chatComposer').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('chatMessage').value.trim();
  if (message) {
    $('chatMessage').value = '';
    sendMessage(message);
  }
});
document.querySelectorAll('.chat-prompts button').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));

$('showRestaurants').addEventListener('click', () => renderRestaurants(featuredRestaurants, 'Good things nearby', 'Open restaurants and delivery estimates from your menu dataset.'));
document.querySelectorAll('.filter-button').forEach((button) => button.addEventListener('click', () => filterRestaurants(button.dataset.filter).catch((error) => bubble(error.message))));
$('profileTrigger').addEventListener('click', () => $('profileDialog').showModal());
$('closeProfile').addEventListener('click', () => $('profileDialog').close());
$('profileDialog').addEventListener('click', (event) => { if (event.target === $('profileDialog')) $('profileDialog').close(); });

$('voiceReplies').addEventListener('click', () => {
  voiceRepliesEnabled = !voiceRepliesEnabled;
  $('voiceReplies').setAttribute('aria-pressed', String(voiceRepliesEnabled));
  $('voiceReplies').textContent = voiceRepliesEnabled ? '🔈 Voice replies on' : '🔈 Voice replies off';
  if (!voiceRepliesEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
});

$('voiceInput').addEventListener('click', () => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    bubble('Voice input is not available in this browser. You can still type in English or Hinglish.');
    return;
  }
  if (recognition) { recognition.stop(); return; }
  recognition = new Recognition();
  recognition.lang = 'en-IN';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  $('voiceInput').setAttribute('aria-pressed', 'true');
  $('voiceInput').title = 'Listening…';
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (transcript) { $('message').value = transcript; sendMessage(transcript); }
  };
  recognition.onerror = () => bubble('I could not hear that clearly. Try again or type your request.');
  recognition.onend = () => {
    recognition = null;
    $('voiceInput').setAttribute('aria-pressed', 'false');
    $('voiceInput').title = 'Speak your order';
  };
  recognition.start();
});

$('groupCreate').addEventListener('click', async () => {
  try {
    const cart = await api('/api/cart');
    if (!cart.items.length) throw new Error('Add an item to your cart first, then start the group from that restaurant.');
    const created = await api('/api/groups', { method: 'POST', body: JSON.stringify({ restaurant_id: cart.items[0].dish.restaurant_id }) });
    const inviteUrl = new URL(location.href);
    inviteUrl.search = new URLSearchParams({ group: created.group_id, invite: created.invite_token }).toString();
    try { await navigator.clipboard.writeText(inviteUrl.toString()); } catch {}
    $('groupStatus').textContent = `Invite link for ${created.restaurant.name}: ${inviteUrl.toString()} · Friends sign in, open it, then add their own dishes.`;
    showGroup(await api(`/api/groups/${encodeURIComponent(created.group_id)}`));
  } catch (error) { bubble(error.message); }
});
start();
