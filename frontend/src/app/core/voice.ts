/** Turns a spoken or typed sentence, in Hindi or English, into product details. */
import { asciiDigits, toMilli, toPaise } from './format';
import { Unit } from './models';
import { Names, distance, soundKey } from './names';

export interface SpokenItem {
  name: string;
  qty: number | null;
  unit: Unit | null;
  buy: number | null;
  sell: number | null;
  /** "Buy" or "sell" was guessed from a word that only sounds like it. */
  guessed?: boolean;
}

const words = (text: string) => text.trim().split(/\s+/);

// 0 to 100 in order. Hindi number words are irregular, so each is listed.
const HINDI = words(`शून्य एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस
  बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस
  चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ
  साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी
  अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे`);
const ENGLISH = words(`zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen
  seventeen eighteen nineteen`);
const TENS = words('twenty thirty forty fifty sixty seventy eighty ninety');

const NUMBERS = new Map<string, number>([
  ...HINDI.map((word, value): [string, number] => [word, value]),
  ...ENGLISH.map((word, value): [string, number] => [word, value]),
  ...TENS.map((word, index): [string, number] => [word, (index + 2) * 10]),
  ['पाँच', 5], ['छः', 6], ['छे', 6], ['छ', 6], ['पन्द्रह', 15], ['अट्ठारह', 18], ['आधा', 0.5], ['आधी', 0.5], ['half', 0.5],
  ['पाव', 0.25], ['डेढ़', 1.5], ['ढाई', 2.5],
]);
/** Added to the number that follows: "सवा दो" is 2.25. */
const EXTRAS = new Map<string, number>([['साढ़े'.normalize('NFC'), 0.5], ['सवा', 0.25], ['पौने', -0.25]]);
const SCALES = new Map([['hundred', 100], ['सौ', 100], ['thousand', 1000], ['हजार', 1000]]);

const UNIT_WORDS: Record<Unit, string> = {
  kg: 'kg kgs kilo kilos kilogram kilograms किलो किलोग्राम केजी किग्रा',
  g: 'g gm gms gram grams ग्राम',
  ltr: 'ltr l liter litre liters litres लीटर लिटर',
  ml: 'ml एमएल मिलीलीटर',
  pkt: 'pkt packet packets पैकेट पैकेट्स',
  pcs: 'pcs pc piece pieces nos पीस नग',
  box: 'box boxes डिब्बा डिब्बे बॉक्स',
  dozen: 'dozen dozens दर्जन',
  bottle: 'bottle bottles बोतल बोतलें',
  strip: 'strip strips पत्ता पत्ते स्ट्रिप',
  pair: 'pair pairs जोड़ी जोड़ा जोड़े',
  set: 'set sets सेट',
  m: 'm meter metre meters metres मीटर',
  bag: 'bag bags बोरी बोरा बोरे बैग',
  roll: 'roll rolls रोल',
};
const UNITS = new Map(Object.entries(UNIT_WORDS).flatMap(([unit, list]) => words(list).map((word): [string, Unit] => [word, unit as Unit])));

const BUY = new Set(words('buy buying bought purchase purchased cost kharid kharida kharidi खरीद खरीदा खरीदी खरीदने खरीदो खरीदें खरीदना लागत परचेज बाइंग'));
const SELL = new Set(words('sell selling sale sold price rate mrp bech becha bechna becho bikri सेलिंग प्राइस बेच बेचा बेचना बेचने बेचो बेचें बिक्री दाम भाव रेट कीमत एमआरपी'));
// These only mean "sell" on their own. In "purchase price" the other word decides.
const PRICE = new Set(words('price rate प्राइस दाम भाव रेट कीमत'));
/** What phones write when "buy" and "sell" are said quickly. Only believed after an item and before a number. */
const MISHEARD = new Map<string, 'buy' | 'sell'>([
  ...words('by bye bai बाय बाई बाइ खरीफ करीब गरीब फरीद').map((word): [string, 'buy'] => [word, 'buy']),
  ...words('cell cells sel sail सेल सैल भेज भेजो भेजा भेजें भेजना बीच बैच बेस बेज').map((word): [string, 'sell'] => [word, 'sell']),
]);
/** These can be real items, so they only mean "sell" right after a buying price. */
const MISHEARD_AFTER_BUY = new Set(words('batch beach badge page beige बीज पेज मेज वेज वेच विच पेच बच बचे बचा'));
// Ignored around numbers, but kept inside a name ("गेहूं का आटा").
const FILLER = new Set(words('rs rupee rupees रुपये रुपए रुपया रूपये and और at for per each is of in का की के में से है पर वाला वाली'));

const same = (text: string) => text.toLowerCase().normalize('NFC').replace(/ज़/g, 'ज').replace(/ज़/g, 'ज');

type Token =
  | { kind: 'number'; value: number; text: string }
  | { kind: 'unit'; unit: Unit; text: string }
  | { kind: 'buy' | 'sell' | 'filler' | 'word'; text: string; guessed?: boolean };

function tokenize(text: string): Token[] {
  const parts = asciiDigits(text)
    .replace(/[₹]/g, ' ')
    .replace(/(\d),(?=\d{2,3}\b)/g, '$1')
    .replace(/[,;:।!?=]/g, ' ')
    // "10kg" becomes "10 kg", but "500mg" and "7up" stay whole.
    .replace(/(^|\s)(\d+(?:\.\d+)?)([a-z\u0900-\u097f]+)/gi, (all, start, digits, word) =>
      UNITS.has(same(word)) ? `${start}${digits} ${word}` : all)
    .replace(/\.(?=\s|$)/g, ' ');
  const tokens: Token[] = [];
  const list = words(parts).filter(Boolean);
  for (let i = 0; i < list.length; i++) {
    const text = list[i];
    const word = same(text);
    if (/^\d+(\.\d+)?$/.test(word)) {
      // A strength such as "500 mg" belongs to the name.
      if (['mg', 'mcg', 'एमजी', 'watt', 'w', 'वाट'].includes(same(list[i + 1] ?? ''))) {
        tokens.push({ kind: 'word', text: `${text} ${list[++i]}` });
        continue;
      }
      tokens.push({ kind: 'number', value: Number(word), text });
    } else if (NUMBERS.has(word)) tokens.push({ kind: 'number', value: NUMBERS.get(word)!, text });
    else if (EXTRAS.has(word)) {
      const extra = EXTRAS.get(word)!;
      const next = same(list[i + 1] ?? '');
      if (SCALES.has(next) && extra !== 0.5) {
        tokens.push({ kind: 'number', value: 1 + extra, text }); // "सवा सौ" is 125
        continue;
      }
      const base = NUMBERS.get(next) ?? (/^\d+$/.test(next) ? Number(next) : null);
      if (base === null) tokens.push({ kind: 'word', text });
      else {
        i++;
        tokens.push({ kind: 'number', value: base + extra, text: `${text} ${list[i]}` });
      }
    } else if (SCALES.has(word)) tokens.push({ kind: 'number', value: SCALES.get(word)!, text });
    else if (UNITS.has(word)) tokens.push({ kind: 'unit', unit: UNITS.get(word)!, text });
    else if (BUY.has(word)) tokens.push({ kind: 'buy', text });
    else if (SELL.has(word)) tokens.push({ kind: 'sell', text });
    else if (FILLER.has(word)) tokens.push({ kind: 'filler', text });
    else tokens.push({ kind: 'word', text });
  }
  const isKeyword = (token?: Token) => token?.kind === 'buy' || (token?.kind === 'sell' && !PRICE.has(same(token.text)));
  return joinNumbers(
    tokens.map((token, i): Token =>
      token.kind === 'sell' && PRICE.has(same(token.text)) && [i - 1, i + 1, i - 2].some((n) => isKeyword(tokens[n]) && (n !== i - 2 || tokens[i - 1].kind === 'filler'))
        ? { kind: 'filler', text: token.text }
        : token),
  );
}

/** "एक सौ बीस" and "one hundred twenty" become 120; "forty five" becomes 45. */
function joinNumbers(tokens: Token[]): Token[] {
  const out: Token[] = [];
  const isWord = (text: string) => !/^\d/.test(text);
  for (const token of tokens) {
    const last = out.at(-1);
    if (token.kind === 'number' && last?.kind === 'number') {
      const scale = SCALES.get(same(token.text));
      if (scale && last.value < scale) {
        last.value *= scale;
        last.text += ` ${token.text}`;
        continue;
      }
      const fits = (last.value % 100 === 0 && last.value > 0 && token.value < 100 && /सौ|हजार|हज़ार|hundred|thousand/i.test(last.text))
        || (TENS.includes(same(last.text)) && token.value >= 1 && token.value < 10 && ENGLISH.includes(same(token.text)));
      if (fits && isWord(token.text)) {
        last.value += token.value;
        last.text += ` ${token.text}`;
        continue;
      }
    }
    out.push({ ...token });
  }
  return out;
}

/** With `billing`, a single number is how many ("2 Maggi"); otherwise it is the price ("Bread 40"). */
export function parseItem(text: string, billing = false): SpokenItem {
  const tokens = tokenize(text);
  return readItem(billing ? tokens : fixMisheard([tokens])[0], billing);
}

/**
 * Several items in one go: "Sugar 10 rice 15 oil 5 litre". A single number is how many.
 * Each piece is what was said between two pauses. Commas also separate items, unless only numbers follow.
 */
export function parseItems(pieces: string[], names?: Names): SpokenItem[] {
  const parts = pieces.flatMap((piece) => asciiDigits(piece).split(/[;।\n]|,(?!\d{2,3}\b)/)).map(tokenize);
  return splitItems(fixMisheard(parts, names)).map((tokens) => readItem(tokens, true)).filter((item) => item.name);
}

/** A single unknown word between two amounts, one letter away from "buy" or "sell". */
function soundsLike(word: string, given: Set<string>): 'buy' | 'sell' | undefined {
  const near = (list: string) => words(list).some((known) => distance(soundKey(word), soundKey(known)) <= 1);
  if (given.has('buy') && near('sell bech बेच सेल भेज')) return 'sell';
  return !given.has('buy') && near('kharid खरीद') ? 'buy' : undefined;
}

/** "Sugar 10 kilo by 40 cell 50" means buy 40, sell 50. A second "cell 20" after the price is an item. */
function fixMisheard(parts: Token[][], names?: Names): Token[][] {
  const isPrice = (token: Token) => token.kind === 'sell' && PRICE.has(same(token.text));
  const all = parts.flat();
  let named = false;
  let counted = false;
  let given = new Set<string>(); // prices this item already has
  all.forEach((token, i) => {
    const word = token.kind === 'word' ? same(token.text) : '';
    const [after, last] = all.slice(i + 1).filter((next) => next.kind !== 'filler' && !isPrice(next));
    let kind = MISHEARD.get(word) ?? (given.has('buy') && MISHEARD_AFTER_BUY.has(word) ? 'sell' : undefined);
    // A word this shop uses in item names is an item, unless a selling price is due.
    if (kind && names?.has(word) && !(kind === 'sell' && given.has('buy') && MISHEARD.has(word))) kind = undefined;
    let guessed = false;
    if (!kind && word && names && !names.has(word) && after?.kind === 'number' && ['number', 'unit'].includes(all[i - 1]?.kind)) {
      kind = soundsLike(word, given);
      guessed = !!kind;
    }
    // "बीज 5 किलो" has its own quantity, so it is an item.
    if (last?.kind === 'unit') kind = undefined;
    // With nothing after it, the price is probably still being said.
    if (kind && (named || given.has('buy')) && !given.has(kind) && (after ? after.kind === 'number' : counted)) {
      Object.assign(token, { kind, guessed });
      for (let n = i + 1; n < all.length && all[n] !== after; n++) all[n].kind = 'filler'; // "by price 40"
    }
    if (token.kind === 'word') {
      named = true;
      counted = false;
      given = new Set();
    } else if (token.kind === 'number') counted = named;
    else if (token.kind === 'buy' || token.kind === 'sell') given.add(token.kind);
  });
  return parts;
}

/** An item said twice is one item. What was said last counts; anything left out the second time is kept. */
export function joinRepeats<T extends { item: SpokenItem; indexes: number[] }>(rows: T[]): T[] {
  const out: T[] = [];
  for (const row of rows) {
    const at = out.findIndex(({ item }) => same(item.name) === same(row.item.name) && (!item.unit || !row.item.unit || item.unit === row.item.unit));
    if (at < 0) {
      out.push(row);
      continue;
    }
    const [old] = out.splice(at, 1);
    const { name, qty, unit, buy, sell } = row.item;
    out.push({
      ...row,
      indexes: [...old.indexes, ...row.indexes],
      item: { name, qty: qty ?? old.item.qty, unit: unit ?? old.item.unit, buy: buy ?? old.item.buy, sell: sell ?? old.item.sell, guessed: row.item.guessed },
    });
  }
  return out;
}

function splitItems(parts: Token[][]): Token[][] {
  const items: Token[][] = [];
  let loose: Token[] = []; // numbers said before any name
  for (const part of parts) {
    let tokens = part;
    // "Sugar 10 kilo", pause, "buy 40 sell 45 rice 15": the prices belong to the sugar.
    const name = part.findIndex((token) => token.kind === 'word');
    if (items.length && name > 0 && (part[0].kind === 'buy' || part[0].kind === 'sell') && part.slice(0, name).some((token) => token.kind === 'number')) {
      items.at(-1)!.push(...part.slice(0, name));
      tokens = part.slice(name);
    }
    if (!tokens.some((token) => token.kind === 'word')) {
      // "Sugar 10 kilo", pause, "buy 40": still the same item.
      (items.at(-1) ?? loose).push(...tokens);
      continue;
    }
    const solid = tokens.filter((token) => token.kind !== 'filler');
    const endsWithName = solid.at(-1)?.kind === 'word';
    // "10 kilo buy 40", then "sugar 10 kilo buy 40": the name was missed, so it was said again.
    const again = (['unit', 'buy', 'sell'] as const).some((kind) => [loose, tokens].every((list) => list.some((token) => token.kind === kind)));
    let item = again ? [] : loose;
    loose = [];
    items.push(item);
    let named = false;
    let counted = false; // a number came after the name
    let numberFirst = solid[0].kind === 'number';
    for (const token of tokens) {
      const at = solid.indexOf(token);
      const [before, next, afterNext] = [solid[at - 1]?.kind, solid[at + 1]?.kind, solid[at + 2]?.kind];
      const nextName = token.kind === 'word' && counted && !/^\d/.test(token.text);
      // "10 kilo sugar 5 kilo rice" and "2 soap 5 oil"
      const nextCount = token.kind === 'number' && numberFirst && before !== 'buy' && before !== 'sell' &&
        ((next === 'unit' && afterNext === 'word') || (next === 'word' && endsWithName));
      if (named && (nextName || nextCount)) {
        items.push((item = []));
        named = counted = false;
        numberFirst = nextCount;
      }
      item.push(token);
      if (token.kind === 'word') named = true;
      else if (token.kind === 'number' && named) counted = true;
    }
  }
  return items;
}

function readItem(tokens: Token[], billing: boolean): SpokenItem {
  const used = new Set<number>();
  const result: SpokenItem = { name: '', qty: null, unit: null, buy: null, sell: null };

  // The last "number + unit" is the quantity. Earlier ones are pack sizes in the name.
  for (let i = tokens.length - 2; i >= 0; i--) {
    const number = tokens[i];
    const unit = tokens[i + 1];
    if (number.kind === 'number' && unit.kind === 'unit') {
      result.qty = toMilli(number.value);
      result.unit = unit.unit;
      used.add(i).add(i + 1);
      break;
    }
  }
  const packs = new Set<number>();
  tokens.forEach((token, i) => {
    if (token.kind === 'number' && tokens[i + 1]?.kind === 'unit' && !used.has(i)) packs.add(i).add(i + 1);
  });

  const free = tokens.map((token, i) => ({ token, i })).filter(({ i }) => !used.has(i) && !packs.has(i));
  const priced = free.filter(({ token }) => ['number', 'buy', 'sell'].includes(token.kind));
  const keywords = priced.filter(({ token }) => token.kind !== 'number');
  const setPrice = (kind: 'buy' | 'sell', value: number) => (result[kind] = toPaise(value));

  if (keywords.length) {
    // "buy 40 sell 45" or "40 में खरीदा 45 में बेचना": whichever comes first sets the order.
    // In "10 buy 40 sell 45" the first number is the quantity, because a number also comes last.
    const step = priced[0].token.kind === 'number' && priced.at(-1)!.token.kind !== 'number' ? -1 : 1;
    priced.forEach(({ token, i }, index) => {
      const other = priced[index + step];
      if ((token.kind === 'buy' || token.kind === 'sell') && other?.token.kind === 'number') {
        setPrice(token.kind, other.token.value);
        used.add(i).add(other.i);
      }
    });
  }
  const left = priced.filter(({ token, i }) => token.kind === 'number' && !used.has(i));
  const numbers = left.map(({ token }) => (token as { value: number }).value);
  if (!keywords.length && numbers.length) {
    if (result.qty === null && (billing || numbers.length >= 2)) result.qty = toMilli(numbers.shift()!);
    if (numbers.length >= 2) {
      setPrice('buy', numbers[0]);
      setPrice('sell', numbers[1]);
    } else if (numbers.length) setPrice('sell', numbers[0]);
    left.forEach(({ i }) => used.add(i));
  } else if (result.qty === null && numbers.length) {
    result.qty = toMilli(numbers[0]);
    used.add(left[0].i);
  }

  // The name is what remains, without filler words at the ends.
  const rest = tokens
    .map((token, i) => ({ token, i }))
    .filter(({ token, i }) => !used.has(i) && token.kind !== 'buy' && token.kind !== 'sell');
  // Fillers only count as part of the name when real words stand on both sides without a gap.
  const name = rest.filter(({ token, i }, index) =>
    token.kind !== 'filler' ||
    (rest[index - 1]?.i === i - 1 && rest[index + 1]?.i === i + 1 && rest[index + 1].token.kind !== 'filler' && rest[index - 1].token.kind !== 'filler'));
  result.name = name.map(({ token }) => token.text).join(' ').trim();
  result.name = result.name.charAt(0).toUpperCase() + result.name.slice(1);
  if (tokens.some((token) => 'guessed' in token && token.guessed)) result.guessed = true;
  return result;
}

// ---- Microphone -------------------------------------------------------------------

export function voiceSupported(): boolean {
  return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
}

export interface Listening {
  stop(): void;
  result: Promise<string>;
}

export class VoiceError extends Error {
  constructor(readonly reason: 'blocked' | 'network' | 'nothing') {
    super(reason);
  }
}

/** Joins the pieces a phone reports. Some Android phones repeat everything so far in each piece. */
export function joinHeard(pieces: string[]): string {
  return pieces.map((piece) => piece.trim()).filter(Boolean)
    .reduce((heard, piece) => (piece.toLowerCase().startsWith(heard.toLowerCase()) ? piece : `${heard} ${piece}`), '');
}

/**
 * The phone offers several versions of the same words. Takes its first one, unless another is clearly
 * better: known item names, with "buy" and "sell" understood. Never one with fewer numbers.
 */
export function pickBest(choices: string[], before: string[], names?: Names): string {
  const rate = (choice: string) => {
    const items = parseItems([...before.slice(-3), choice], names);
    const numbers = items.flatMap(({ qty, buy, sell }) => [qty, buy, sell]).filter((value) => value !== null).length;
    const points = items.reduce((sum, item) =>
      sum + (names?.knows(names.fix(item.name)) ? 3 : -2) + +(item.buy !== null) + +(item.sell !== null) - (item.guessed ? 2 : 0), numbers);
    return { numbers, points };
  };
  if (choices.length < 2) return choices[0];
  const first = rate(choices[0]);
  let [best, points] = [choices[0], first.points + 1];
  for (const choice of choices.slice(1)) {
    const other = rate(choice);
    if (other.numbers >= first.numbers && other.points > points) [best, points] = [choice, other.points];
  }
  return best;
}

/** What was said between pauses. Words still being recognised form one last piece. */
export function heardPieces(results: { text: string; final: boolean }[]): string[] {
  let pieces: string[] = [];
  let open = false;
  for (const { text: raw, final } of results) {
    const text = raw.trim();
    if (!text) continue;
    // The phone may write "10kg" first and "10 kg" later.
    const letters = (value: string) => value.toLowerCase().replace(/[\s,.।]/g, '');
    const repeats = (start: string) => !!letters(start) && letters(text).startsWith(letters(start));
    if (repeats(pieces.join(' '))) pieces = [text];
    else if (repeats(pieces.at(-1) ?? '')) pieces[pieces.length - 1] = text;
    else if (open && !final) pieces[pieces.length - 1] += ` ${text}`;
    else pieces.push(text);
    open = !final;
  }
  return pieces;
}

export interface Dictation {
  /** Ends the recording. Resolves when the last words have arrived. */
  stop(): Promise<void>;
}

/** Listens until stop() is called. Browsers end a recording after a pause, so it is started again each time. */
export function dictate(
  lang: 'hi' | 'en',
  on: { started: () => void; heard: (pieces: string[]) => void; failed: (reason: VoiceError['reason']) => void },
  pick: (choices: string[], before: string[]) => string = (choices) => choices[0],
): Dictation {
  const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const earlier: string[] = [];
  let current: any = null;
  let finished = false;
  let announced = false;
  let quickEnds = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended: (() => void) | undefined;

  const finish = () => {
    finished = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', begin);
  };
  const fail = (reason: VoiceError['reason']) => {
    if (finished) return;
    finish();
    on.failed(reason);
  };
  function begin() {
    // In the background the microphone stays off. Coming back starts it again.
    if (finished || current || document.hidden) return;
    clearTimeout(timer);
    const recognition = new Recognition();
    const since = Date.now();
    let now: string[] = [];
    current = recognition;
    recognition.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;
    const picked = new Map<string, string>(); // results come again with every new word
    recognition.onstart = () => {
      if (!announced && !finished) on.started();
      announced = true;
    };
    recognition.onresult = (event: any) => {
      if (current !== recognition) return;
      const before = [...earlier];
      now = heardPieces(Array.from(event.results as ArrayLike<any>, (r, index) => {
        let text: string = r[0].transcript;
        if (r.isFinal && r.length > 1) {
          const choices = Array.from(r as ArrayLike<any>, (choice) => choice.transcript as string);
          const key = `${index} ${choices.join('|')}`;
          if (!picked.has(key)) picked.set(key, pick(choices, [...before]));
          text = picked.get(key)!;
        }
        if (r.isFinal) before.push(text);
        return { text, final: r.isFinal };
      }));
      on.heard([...earlier, ...now]);
    };
    recognition.onerror = (event: any) => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) fail('blocked');
      else if (event.error === 'network') fail('network');
    };
    recognition.onend = () => {
      if (current !== recognition) return;
      current = null;
      earlier.push(...now);
      ended?.();
      if (finished) return;
      quickEnds = now.length || Date.now() - since > 1000 ? 0 : quickEnds + 1;
      if (quickEnds >= 5) fail('nothing');
      else timer = setTimeout(begin, quickEnds * 300);
    };
    try {
      recognition.start();
    } catch {
      recognition.onend();
    }
  }
  document.addEventListener('visibilitychange', begin);
  begin();
  return {
    async stop() {
      finish();
      if (!current) return;
      const last = new Promise<void>((resolve) => (ended = resolve));
      current.stop();
      await Promise.race([last, new Promise((resolve) => setTimeout(resolve, 1500))]);
      current?.abort?.();
      current = null;
    },
  };
}

/** Says a sentence aloud. Goes on without it when the phone has no voice for the language. */
export function sayAloud(text: string, lang: 'hi' | 'en'): { done: Promise<void>; cancel: () => void } {
  const speech = window.speechSynthesis;
  if (!speech) return { done: Promise.resolve(), cancel: () => undefined };
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const voices = speech.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith(lang));
  const voice = voices.find((v) => v.lang.replace('_', '-') === utterance.lang) ?? voices[0];
  if (voice) utterance.voice = voice;
  let cancel = () => speech.cancel();
  const done = new Promise<void>((resolve) => {
    let timer = setTimeout(() => cancel(), 2500); // never started
    const end = () => {
      clearTimeout(timer);
      resolve();
    };
    cancel = () => {
      speech.cancel();
      end();
    };
    utterance.onstart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => cancel(), 15000); // never ended
    };
    utterance.onend = utterance.onerror = end;
  });
  speech.cancel();
  speech.speak(utterance);
  return { done, cancel: () => cancel() };
}

/** Call from a tap, so the phone allows the sound. The result plays one short beep. */
export function prepareBeep(): () => void {
  const Context = window.AudioContext ?? (window as any).webkitAudioContext;
  if (!Context) return () => undefined;
  const audio: AudioContext = new Context();
  void audio.resume().catch(() => undefined);
  return () => {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 880;
    volume.gain.setValueAtTime(0.3, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
    tone.connect(volume).connect(audio.destination);
    tone.onended = () => void audio.close();
    tone.start();
    tone.stop(audio.currentTime + 0.25);
  };
}

/** Listen for one sentence. `onText` receives words while the person is speaking. */
export function listen(lang: 'hi' | 'en', onText: (text: string) => void): Listening {
  const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  const recognition = new Recognition();
  recognition.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  const result = new Promise<string>((resolve, reject) => {
    let text = '';
    recognition.onresult = (event: any) => {
      text = joinHeard(Array.from(event.results as ArrayLike<any>, (r) => r[0].transcript));
      onText(text);
    };
    recognition.onerror = (event: any) => {
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) reject(new VoiceError('blocked'));
      else if (event.error === 'network') reject(new VoiceError('network'));
    };
    recognition.onend = () => (text ? resolve(text) : reject(new VoiceError('nothing')));
  });
  recognition.start();
  return { stop: () => recognition.stop(), result };
}
