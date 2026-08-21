// Profanity screen for leaderboard names. Deliberately modest: catches slurs
// and obvious crude names with leetspeak tricks, not every possible insult.
//
// STRONG terms are unambiguous even inside a longer word. TOKEN terms are
// short or common enough inside real names (Cassandra, Dickens, Hitchcock)
// that they only match as whole tokens.
const STRONG = [
  'fuck', 'cunt', 'bitch', 'whore', 'slut', 'asshole', 'faggot', 'jizz',
  'nigger', 'nigga', 'kike', 'wetback', 'chink', 'tranny', 'beaner',
  'blowjob', 'handjob', 'dildo', 'queef', 'nutsack', 'douche', 'penis',
  'vagina', 'twat', 'wank', 'hitler', 'shit',
];
const TOKENS = [
  'ass', 'tit', 'tits', 'cock', 'dick', 'cum', 'coon', 'nazi', 'anal',
  'rape', 'rapist', 'dyke', 'fag', 'homo', 'negro', 'paki', 'spaz',
  'gook', 'spic', 'retard', 'porn', 'boner', 'hoe', 'semen',
];

const LEET = {
  0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g',
  '@': 'a', '$': 's', '!': 'i', '+': 't',
};

const collapse = (s) => s.replace(/(.)\1+/g, '$1');

export function isProfane(name) {
  // CamelCase concatenations token-split at the case boundary (AssMan -> ass man)
  const spaced = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  let norm = '';
  for (const ch of spaced) norm += LEET[ch] ?? ch;

  // spaced or punctuated spellings collapse into the letters-only view
  const letters = norm.replace(/[^a-z]/g, '');
  const squeezed = collapse(letters);
  for (const term of STRONG) {
    if (letters.includes(term) || squeezed.includes(term)) return true;
  }

  const tokens = new Set();
  for (const tok of norm.split(/[^a-z]+/)) {
    if (!tok) continue;
    tokens.add(tok);
    tokens.add(collapse(tok));
  }
  return TOKENS.some((term) => tokens.has(term));
}
