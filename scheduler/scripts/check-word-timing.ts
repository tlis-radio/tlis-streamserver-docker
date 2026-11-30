// Checks the rules for word times in a corrected transcript (src/lib/wordTiming.ts).
//   node scripts/check-word-timing.ts
import { BadEdit, cleanWords, mustFit, spread } from '../src/lib/wordTiming.ts';

let failed = 0;
const ok = (name: string, cond: boolean, got?: unknown) => { if (!cond) { failed++; console.log('FAIL', name, got === undefined ? '' : JSON.stringify(got)); } else console.log('ok  ', name); };
const refused = (name: string, fn: () => unknown) => { try { fn(); ok(name, false, 'was accepted'); } catch (e) { ok(name, e instanceof BadEdit, String(e)); } };

// timed words as an agent sends them
const w = cleanWords([['Ale', 1000, 1200], ['nie', 1200, 1500, 80]]);
ok('clean words keep text and times', w[0][0] === 'Ale' && w[0][1] === 1000 && w[1][2] === 1500, w);
ok('a missing confidence means sure (100), a given one stays', w[0][3] === 100 && w[1][3] === 80, w);
refused('two words in one entry are refused', () => cleanWords([['Ale nie', 0, 100]]));
refused('an end before its start is refused', () => cleanWords([['a', 200, 100]]));
refused('overlapping words are refused', () => cleanWords([['a', 0, 300], ['b', 200, 400]]));
refused('words out of order are refused', () => cleanWords([['a', 500, 600], ['b', 100, 200]]));
refused('an empty list is refused', () => cleanWords([]));

// words without times share a stretch by length
const s = spread('Ale nie že', 2000, 3000);
ok('spread: first word starts at the start of the stretch', s[0][1] === 2000, s);
ok('spread: last word ends at the end of the stretch', s[s.length - 1][2] === 3000, s);
ok('spread: words touch and never overlap', s.every((x, i) => x[2] > x[1] && (i === 0 || x[1] >= s[i - 1][2])), s);
ok('spread: a longer word gets more time', (() => { const t = spread('a kalistenike', 0, 1000); return t[1][2] - t[1][1] > t[0][2] - t[0][1]; })());
ok('spread: times are marked as estimated (confidence 0)', s.every((x) => x[3] === 0), s);
ok('spread: nothing leaves the stretch', s.every((x) => x[1] >= 2000 && x[2] <= 3000), s);
refused('spread: more words than milliseconds is refused', () => spread('a b c d', 0, 2));
refused('spread: empty text is refused', () => spread('   ', 0, 1000));

// new timed words may not push into their neighbours
mustFit(cleanWords([['x', 1200, 1400]]), 1200, 1500, 'the gap'); ok('a word inside its gap is accepted', true);
refused('a word that starts before its gap is refused', () => mustFit(cleanWords([['x', 1100, 1400]]), 1200, 1500, 'the gap'));
refused('a word that ends after its gap is refused', () => mustFit(cleanWords([['x', 1300, 1600]]), 1200, 1500, 'the gap'));

console.log(failed ? `${failed} FAILED` : 'all word-timing rules hold');
process.exit(failed ? 1 : 0);
