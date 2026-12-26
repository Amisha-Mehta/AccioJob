import assert from 'node:assert/strict';
import { dishes } from '../src/store.js';
import { getTimeSuggestions, timeOfDay } from '../src/suggestions.js';

const at = (iso) => timeOfDay(new Date(iso)).id;
assert.equal(at('2026-12-26T01:30:00Z'), 'breakfast');
assert.equal(at('2026-12-26T06:00:00Z'), 'lunch');
assert.equal(at('2026-12-26T10:00:00Z'), 'snack');
assert.equal(at('2026-12-26T12:45:00Z'), 'dinner');
assert.equal(at('2026-12-26T20:00:00Z'), 'late');
process.env.TWIGGY_NOW_ISO = '2026-12-26T18:00:00+05:30';
const user = { id: 'suggestion-smoke', profile: { city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 500, address: {} } };
const result = getTimeSuggestions(user, new Date('2026-12-26T12:30:00Z'));
assert.equal(result.time_of_day, 'dinner');
assert.ok(result.suggestions.length > 0);
for (const restaurant of result.suggestions) for (const item of restaurant.featured_items) {
  const dish = dishes.find((candidate) => candidate.id === item.id);
  assert.ok(dish && dish.veg_type === 'veg' && dish.price <= 500 && !dish.allergens.includes('peanut'));
}
console.log(JSON.stringify({ dayparts: 5, safeDatasetSuggestions: result.suggestions.length, city: result.city }, null, 2));
