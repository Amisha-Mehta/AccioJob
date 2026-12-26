import assert from 'node:assert/strict';
import { normalizeHinglishPrompt } from '../src/hinglish.js';

const cases = [
  ['haanji', 'yes'],
  ['nahi', 'no'],
  ['mujhe menu dikhao', 'show menu'],
  ['mujhe noodles chahiye', 'noodles'],
  ['peanut ke bina veg food 400 ke andar', 'without peanut veg food under 400'],
  ['kadai paneer add kar do', 'add kadai paneer'],
  ['kadai paneer hata do', 'remove kadai paneer'],
  ['do bana do', 'make it two'],
  ['cart khaali karo', 'clear my cart'],
  ['kam teekha noodles', 'less spicy noodles']
];

for (const [input, expected] of cases) assert.equal(normalizeHinglishPrompt(input), expected, `Hinglish: ${input}`);
console.log(JSON.stringify({ passed: cases.length, cases: cases.map(([input]) => input) }, null, 2));
