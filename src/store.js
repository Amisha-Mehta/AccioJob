import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, '..', 'data');
const statePath = process.env.TWIGGY_STATE_PATH || path.resolve(here, '..', '.data', 'state.json');

export const restaurants = JSON.parse(fs.readFileSync(path.join(dataDir, 'restaurants.json'), 'utf8'));
export const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, 'dishes.json'), 'utf8'));
export const restaurantById = new Map(restaurants.map((r) => [r.id, r]));
export const dishById = new Map(dishes.map((d) => [d.id, d]));

const empty = () => ({ users: {}, tokens: {}, carts: {}, orders: {}, confirmations: {}, groups: {} });
fs.mkdirSync(path.dirname(statePath), { recursive: true });
let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : empty();
export function readState() { return state; }
export function writeState() {
  const tmp = `${statePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, statePath);
}
export function mutate(fn) { const result = fn(state); writeState(); return result; }
