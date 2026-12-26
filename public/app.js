let token = localStorage.getItem('twiggy_token');
let loginMode = 'signup';
let voiceRepliesEnabled = false;
let recognition = null;
let activeGroupId = null;
let pendingGroupConfirmation = null;
let savedBudget = 500;
const $ = (id) => document.getElementById(id);
const dialog = $('login');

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
    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = 'g';
    content = document.createElement('div');
    const label = document.createElement('div');
    label.className = 'bubble-label';
    label.textContent = 'GENIE';
    body = document.createElement('div');
    body.className = 'bubble-copy';
    body.textContent = text;
    content.append(label, body);
    el.append(avatar, content);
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
    ? `₹${cart.subtotal - savedBudget} over your ₹${savedBudget} budget. Genie will ask before continuing.`
    : `₹${left} left in your ₹${savedBudget} budget.`;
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
  const result = await api('/api/suggestions');
  $('suggestionHeading').textContent = `${result.label} · ${result.city} · based on the supplied menu`;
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
}

async function refresh() {
  const user = await api('/api/me');
  $('diet').value = user.profile.diet;
  $('city').value = user.profile.city;
  savedBudget = Number(user.profile.budget ?? 500);
  $('budget').value = savedBudget;
  $('address').value = user.profile.address?.label || '';
  $('allergens').value = (user.profile.allergens || []).join(', ');
  $('account').textContent = user.profile.city;
  drawCart(await api('/api/cart'));
  await loadCuisineChoices();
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
  if (!token) { dialog.showModal(); return; }
  try { await refresh(); }
  catch { localStorage.removeItem('twiggy_token'); token = null; dialog.showModal(); }
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('loginError').textContent = '';
  try {
    const payload = { email: $('email').value, password: $('password').value };
    const result = loginMode === 'signup'
      ? await api('/api/auth/signup', { method: 'POST', body: JSON.stringify({ ...payload, profile: { diet: 'veg', city: $('loginCity').value, allergens: [], budget: 500 } }) })
      : await api('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
    token = result.token;
    localStorage.setItem('twiggy_token', token);
    dialog.close();
    await refresh();
  } catch (error) { $('loginError').textContent = error.message; }
});

$('switchLogin').addEventListener('click', () => {
  loginMode = loginMode === 'signup' ? 'login' : 'signup';
  $('loginForm').querySelector('.save').textContent = loginMode === 'signup' ? 'Create my account' : 'Log in';
  $('switchLogin').textContent = loginMode === 'signup' ? 'Log in' : 'Create an account';
  $('loginForm').querySelector('h2').textContent = loginMode === 'signup' ? 'Let’s find your next favourite.' : 'Welcome back.';
});

$('saveProfile').addEventListener('click', async () => {
  try {
    await api('/api/me', { method: 'PATCH', body: JSON.stringify({ diet: $('diet').value, city: $('city').value, budget: Number($('budget').value), address: $('address').value.trim() ? { label: $('address').value.trim() } : null, allergens: $('allergens').value.split(',').map((value) => value.trim()).filter(Boolean) }) });
    await refresh();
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
  const submit = $('composer').querySelector('button');
  submit.disabled = true;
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
    bubble(result.message, 'genie', result.tool_calls, result.menu, result.restaurants, result.order, pending);
    if (voiceRepliesEnabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const spoken = new SpeechSynthesisUtterance(result.message);
      spoken.lang = 'en-IN';
      window.speechSynthesis.speak(spoken);
    }
    drawCart(result.cart || await api('/api/cart'));
  } catch (error) { pending.querySelector('.bubble-copy').textContent = error.message; }
  finally { submit.disabled = false; $('message').focus(); }
}

$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  if ($('message').value.trim()) sendMessage($('message').value.trim());
});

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
