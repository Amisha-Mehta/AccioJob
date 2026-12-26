let mode = 'signup';
const $ = (id) => document.getElementById(id);

if (localStorage.getItem('twiggy_token')) location.replace('/');

function setMode(nextMode) {
  mode = nextMode;
  const isSignup = mode === 'signup';
  $('signupFields').hidden = !isSignup;
  $('signupFields').querySelectorAll('input, select').forEach((field) => { field.disabled = !isSignup; });
  $('password').autocomplete = isSignup ? 'new-password' : 'current-password';
  $('authEyebrow').textContent = isSignup ? 'LET US GET YOU SET UP' : 'GOOD TO HAVE YOU BACK';
  $('authTitle').innerHTML = isSignup ? 'A few details,<br>then the good stuff.' : 'Welcome<br>back.';
  $('authDescription').textContent = isSignup ? 'Your delivery details help us make every order yours.' : 'Log in to pick up where your cravings left off.';
  $('authSubmit').innerHTML = isSignup ? 'Create my account <span>→</span>' : 'Log in <span>→</span>';
  $('authSwitchText').textContent = isSignup ? 'Already have an account?' : 'New to Twiggy Genie?';
  $('authSwitch').textContent = isSignup ? 'Log in' : 'Create an account';
  $('authError').textContent = '';
}

$('authSwitch').addEventListener('click', () => setMode(mode === 'signup' ? 'login' : 'signup'));
$('authForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('authError').textContent = '';
  if (!$('authForm').reportValidity()) return;
  $('authSubmit').disabled = true;
  $('authSubmit').textContent = mode === 'signup' ? 'Setting up your account…' : 'Logging you in…';
  try {
    const common = { email: $('email').value.trim(), password: $('password').value };
    const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const payload = mode === 'signup'
      ? { ...common, profile: { name: $('fullName').value.trim(), phone: $('phone').value.trim(), address: { label: $('address').value.trim() }, city: $('city').value, diet: $('diet').value, allergens: [], budget: 500 } }
      : common;
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Could not sign you in. Please try again.');
    localStorage.setItem('twiggy_token', result.token);
    location.replace('/');
  } catch (error) {
    $('authError').textContent = error.message;
  } finally {
    $('authSubmit').disabled = false;
    if (mode === 'signup') $('authSubmit').innerHTML = 'Create my account <span>→</span>';
    else $('authSubmit').innerHTML = 'Log in <span>→</span>';
  }
});
