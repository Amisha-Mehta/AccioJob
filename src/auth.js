import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mutate, readState } from './store.js';

const diets = new Set(['veg', 'jain', 'eggetarian', 'nonveg']);
export function validateProfile(profile) {
  if (!profile || !diets.has(profile.diet)) throw new Error('diet must be veg, jain, eggetarian, or nonveg');
  if (!Array.isArray(profile.allergens || [])) throw new Error('allergens must be an array');
  if (typeof profile.city !== 'string' || !profile.city.trim()) throw new Error('city is required');
  return { diet: profile.diet, allergens: profile.allergens || [], city: profile.city, budget: Number(profile.budget || 500), address: profile.address || null };
}
function createUser(profile, email = null, password = null) {
  const id = `U-${randomBytes(12).toString('hex')}`;
  const token = `twg_${randomBytes(32).toString('base64url')}`;
  const passwordSalt = password ? randomBytes(16).toString('hex') : null;
  const passwordHash = password ? scryptSync(password, passwordSalt, 64).toString('hex') : null;
  mutate((s) => { s.users[id] = { id, email, passwordSalt, passwordHash, profile: validateProfile(profile), created_at: new Date().toISOString() }; s.tokens[createHash('sha256').update(token).digest('hex')] = id; });
  return { token, user: readState().users[id] };
}
export function evalToken(profile) { return { token: createUser(profile).token }; }
export function signup({ email, password, profile }) {
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw new Error('A valid email is required');
  if (typeof password !== 'string' || password.length < 10) throw new Error('Password must be at least 10 characters');
  if (Object.values(readState().users).some((u) => u.email?.toLowerCase() === email.toLowerCase())) throw new Error('Email already registered');
  const result = createUser(profile, email.toLowerCase(), password);
  return { token: result.token, profile: result.user.profile };
}
export function login({ email, password }) {
  const user = Object.values(readState().users).find((u) => u.email === String(email || '').toLowerCase());
  if (!user || !user.passwordHash) throw new Error('Invalid email or password');
  const actual = scryptSync(String(password || ''), user.passwordSalt, 64);
  const expected = Buffer.from(user.passwordHash, 'hex');
  if (!timingSafeEqual(actual, expected)) throw new Error('Invalid email or password');
  const token = `twg_${randomBytes(32).toString('base64url')}`;
  mutate((s) => { s.tokens[createHash('sha256').update(token).digest('hex')] = user.id; });
  return { token, profile: user.profile };
}
export function updateProfile(user, patch) {
  return mutate((s) => { s.users[user.id].profile = validateProfile({ ...user.profile, ...patch }); return s.users[user.id].profile; });
}
