/** Turns a spoken or typed sentence, in Hindi or English, into product details. */
import { asciiDigits, toMilli, toPaise } from './format';
import { Unit } from './models';

export interface SpokenItem {
  name: string;
  qty: number | null;
  unit: Unit | null;
  buy: number | null;
  sell: number | null;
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

const BUY = new Set(words('buy buying bought purchase purchased cost kharid खरीद खरीदा खरीदी खरीदने खरीदना लागत'));
const SELL = new Set(words('sell selling sale sold price rate mrp becho bikri बेच बेचा बेचना बेचने बिक्री दाम भाव रेट कीमत एमआरपी'));
// These only mean "sell" on their own. In "purchase price" the other word decides.
const PRICE = new Set(words('price rate दाम भाव रेट कीमत'));
// Ignored around numbers, but kept inside a name ("गेहूं का आटा").
const FILLER = new Set(words('rs rupee rupees रुपये रुपए रुपया रूपये and और at for per each is of in का की के में से है पर वाला वाली'));

const same = (text: string) => text.toLowerCase().normalize('NFC').replace(/ज़/g, 'ज').replace(/ज़/g, 'ज');

type Token =
  | { kind: 'number'; value: number; text: string }
  | { kind: 'unit'; unit: Unit; text: string }
  | { kind: 'buy' | 'sell' | 'filler' | 'word'; text: string };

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
    const step = priced[0].token.kind === 'number' ? -1 : 1;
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
