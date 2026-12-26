import { searchRestaurants, getMenu } from './commerce.js';

const periods = [
  { id: 'breakfast', start: 5, end: 11, label: 'Breakfast picks', restaurant: /south indian|cafe|bakery|breakfast/i, dish: /idli|dosa|poha|upma|paratha|pancake|toast|sandwich/i },
  { id: 'lunch', start: 11, end: 15, label: 'Lunch picks', restaurant: /indian|bengali|punjabi|thali/i, dish: /thali|meal|rice|dal|curry|bowl|paratha/i },
  { id: 'snack', start: 15, end: 18, label: 'Afternoon picks', restaurant: /cafe|bakery|dessert|chaat|snack/i, dish: /chaat|samosa|roll|sandwich|cake|pastry|dessert|fries/i },
  { id: 'dinner', start: 18, end: 23, label: 'Dinner picks', restaurant: /indian|chinese|italian|japanese|thai|korean/i, dish: /biryani|noodle|pasta|pizza|curry|paneer|rice|ramen/i },
  { id: 'late', start: 23, end: 5, label: 'Late night picks', restaurant: /indian|cafe|chinese|italian/i, dish: /noodle|rice|sandwich|roll|pizza|curry/i }
];

export function timeOfDay(at = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(at));
  return periods.find((period) => period.start < period.end ? hour >= period.start && hour < period.end : hour >= period.start || hour < period.end);
}

export function getTimeSuggestions(user, at = new Date()) {
  const period = timeOfDay(at);
  const restaurants = searchRestaurants(user, { city: user.profile.city, open_now: true, limit: 50 });
  const picks = restaurants.map((restaurant) => {
    const menu = getMenu(user, restaurant.id, { max_price: user.profile.budget }).items;
    const featured = menu.map((dish) => ({
      dish,
      score: (period.dish.test(dish.name) ? 3 : 0) + (period.restaurant.test(restaurant.cuisine) ? 2 : 0)
    })).sort((a, b) => b.score - a.score || a.dish.price - b.dish.price).slice(0, 2).map(({ dish }) => ({ id: dish.id, name: dish.name, price: dish.price }));
    return { ...restaurant, featured_items: featured, score: featured.reduce((sum, dish) => sum + (period.dish.test(dish.name) ? 3 : 0), 0) + (period.restaurant.test(restaurant.cuisine) ? 2 : 0) };
  }).filter((restaurant) => restaurant.featured_items.length).sort((a, b) => b.score - a.score || b.rating - a.rating).slice(0, 5)
    .map(({ score, ...restaurant }) => restaurant);
  return { time_of_day: period.id, label: period.label, timezone: 'Asia/Kolkata', city: user.profile.city, suggestions: picks };
}
