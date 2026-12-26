const normalizeSpace = (value) => String(value || '').trim().replace(/\s+/g, ' ');

export function normalizeHinglishPrompt(input) {
  let prompt = normalizeSpace(input);
  const lower = prompt.toLowerCase();
  if (/^(haan|han|haanji|yes)$/i.test(lower)) return 'yes';
  if (/^(nahi|nahin|no)$/i.test(lower)) return 'no';
  if (/^(?:jo\s+)?(?:open|khule?|khuli)\s+(?:hai|hain|ho)\s+(?:vo|woh)\s+(?:dikhao|dikhado|batao|show)$/i.test(lower)
    || /^(?:koi\s+bhi\s+)?(?:jo\s+)?(?:abhi\s+)?(?:open|khula|khule|khuli)\s+(?:ho|hai|hain)$/i.test(lower)
    || /^koi\s+bhi\s+jo\s+abhi\s+khula\s+ho$/i.test(lower)) return 'show open restaurants';
  if (/^(cart\s+)?khaali\s+(?:kar(?:o|na)?|clear)$/i.test(lower)) return 'clear my cart';
  if (/^(menu\s+)?(?:dikhao|dikhana|batao)$/i.test(lower)) return 'show menu';
  if (/^(mujhe\s+)?menu\s+(?:dikhao|dikhana|batao)$/i.test(lower)) return 'show menu';
  if (/^(?:do|2)\s+(?:bana\s+do|kar\s+do)$/i.test(lower)) return 'make it two';

  prompt = prompt.replace(/\b(?:mujhe|mere\s+liye|please)\b/gi, ' ');
  prompt = prompt.replace(/\b(?:chahiye|chaahiye|de\s+do|order\s+kar\s+do|mangwa\s+do)\b/gi, ' ');
  prompt = prompt.replace(/\bmenu\s+(?:dikhao|dikhana|batao)\b/gi, 'show menu');
  prompt = prompt.replace(/\b(peanuts?|dairy|milk|eggs?|gluten|soy|soya|shellfish|shrimp|prawns?|nuts?)\s+ke\s+bina\b/gi, 'without $1');
  prompt = prompt.replace(/\b(?:bina|ke\s+bina)\s+(peanuts?|dairy|milk|eggs?|gluten|soy|soya|shellfish|shrimp|prawns?|nuts?)\b/gi, 'without $1');
  prompt = prompt.replace(/\b(\d[\d,]*)\s*(?:rupees?|rupaye|rs)\s+se\s+kam\b/gi, 'under $1');
  prompt = prompt.replace(/\b(\d[\d,]*)\s+ke\s+andar\b/gi, 'under $1');
  prompt = prompt.replace(/\b(?:kam\s+teekha|kam\s+tikka|less\s+teekha)\b/gi, 'less spicy');
  prompt = prompt.replace(/\b([a-z][a-z0-9()' -]{1,60}?)\s+(?:add\s+kar\s+do|cart\s+mein\s+daal\s+do)\b/gi, 'add $1');
  prompt = prompt.replace(/\b([a-z][a-z0-9()' -]{1,60}?)\s+(?:hata\s+do|nikal\s+do)\b/gi, 'remove $1');
  return normalizeSpace(prompt.replace(/[.,!?]+/g, ' '));
}
