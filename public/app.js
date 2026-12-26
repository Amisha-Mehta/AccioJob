let token = localStorage.getItem('twiggy_token');
let loginMode = 'signup';
let voiceRepliesEnabled = false;
let recognition = null;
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
    line.append(label, price);
    host.append(line);
  }
}

async function loadCuisineChoices() {
  const restaurants = await api('/api/restaurants?limit=50');
  const cuisines = [...new Set(restaurants.map((restaurant) => restaurant.cuisine))].sort();
  const host = $('suggestions');
  host.replaceChildren();
  for (const cuisine of cuisines) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = cuisine;
    button.addEventListener('click', () => sendMessage(cuisine));
    host.append(button);
  }
}

async function refresh() {
  const user = await api('/api/me');
  $('diet').value = user.profile.diet;
  $('city').value = user.profile.city;
  $('allergens').value = (user.profile.allergens || []).join(', ');
  $('account').textContent = user.profile.city;
  drawCart(await api('/api/cart'));
  await loadCuisineChoices();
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
    await api('/api/me', { method: 'PATCH', body: JSON.stringify({ diet: $('diet').value, city: $('city').value, allergens: $('allergens').value.split(',').map((value) => value.trim()).filter(Boolean) }) });
    await refresh();
    bubble('Preferences saved. I’ll use these for every recommendation.');
  } catch (error) { bubble(error.message); }
});

async function sendMessage(text) {
  if (!token) { dialog.showModal(); return; }
  bubble(text, 'user');
  $('message').value = '';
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
start();
