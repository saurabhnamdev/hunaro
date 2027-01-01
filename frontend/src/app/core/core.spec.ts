import vectors from '../../../../docs/bill-vectors.json';
import { computeBill } from './billing';
import { cleanPhone, financialYear, money, newId, newToken, paiseText, plain, toMilli, toPaise } from './format';
import { Product } from './models';
import { Names } from './names';
import { searchProducts } from './search';
import { dictate, heardPieces, joinHeard, joinRepeats, parseItem, parseItems, pickBest } from './voice';

describe('billing', () => {
  it('matches the server on every shared case', () => {
    for (const { name, lines, expect: expected, ...options } of vectors as any[]) {
      const bill = computeBill(lines, options);
      const { lines: out, ...totals } = bill;
      const { lines: expectedLines, ...expectedTotals } = expected;
      expect(totals, name).toEqual(expectedTotals);
      expect(out.map((l) => [l.gross, l.discount, l.taxable, l.tax, l.total]), name).toEqual(expectedLines);
    }
  });
});

describe('format', () => {
  it('reads typed numbers', () => {
    expect(toPaise('12.5')).toBe(1250);
    expect(toPaise('₹1,234.565')).toBe(123457);
    expect(toPaise('०.२९')).toBe(29);
    expect(toMilli('.25')).toBe(250);
    for (const bad of ['', 'abc', '1.2.3', '1e5', null]) expect(toPaise(bad)).toBeNull();
  });
  it('writes numbers', () => {
    expect(paiseText(5)).toBe('0.05');
    expect(paiseText(-1250)).toBe('-12.50');
    expect(plain(10000, 3)).toBe('10');
    expect(plain(100, 2)).toBe('1');
    expect(plain(0, 2)).toBe('0');
    expect(money(12345600)).toBe('₹1,23,456');
    expect(money(4550)).toBe('₹45.50');
  });
  it('cleans phone numbers', () => {
    expect(cleanPhone('+91 98765-43210')).toBe('9876543210');
    expect(cleanPhone('098765 43210')).toBe('9876543210');
    expect(cleanPhone('12345')).toBeNull();
  });
  it('changes financial year at midnight in India', () => {
    expect(financialYear(new Date('2027-03-31T18:29:00Z'))).toBe('2627');
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2728');
  });
  it('makes ids and links the server accepts', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });
});

describe('voice entry', () => {
  const cases: [string, string, number | null, string | null, number | null, number | null][] = [
    ['Sugar 10 kg buy 40 sell 45', 'Sugar', 10, 'kg', 40, 45],
    ['sugar 10 kilo purchase price 40 rupees selling price 45 rupees', 'Sugar', 10, 'kg', 40, 45],
    ['चीनी 10 किलो खरीद 40 बेच 45', 'चीनी', 10, 'kg', 40, 45],
    ['चीनी दस किलो 40 रुपये में खरीदा 45 रुपये में बेचना है', 'चीनी', 10, 'kg', 40, 45],
    ['गेहूं का आटा पच्चीस किलो खरीद दाम बत्तीस बेचने का दाम छत्तीस', 'गेहूं का आटा', 25, 'kg', 32, 36],
    ['Sugar 10kg 40 45', 'Sugar', 10, 'kg', 40, 45],
    ['Soap 20 35', 'Soap', 20, null, null, 35],
    ['Notebook 25 30 40', 'Notebook', 25, null, 30, 40],
    ['Bread 40', 'Bread', null, null, null, 40],
    ['Tata Salt 1 kg 20 packet sell 28', 'Tata Salt 1 kg', 20, 'pkt', null, 28],
    ['Paracetamol 500 mg 10 strip 15 20', 'Paracetamol 500 mg', 10, 'strip', 15, 20],
    ['ढाई किलो जीरा 300', 'जीरा', 2.5, 'kg', null, 300],
    ['तेल साढ़े तीन लीटर एक सौ बीस', 'तेल', 3.5, 'ltr', null, 120],
    ['oil five litre one hundred twenty', 'Oil', 5, 'ltr', null, 120],
    ['chawal pachas', 'Chawal pachas', null, null, null, null],
    ['Milk', 'Milk', null, null, null, null],
    ['घी एक किलो सवा सौ', 'घी', 1, 'kg', null, 125],
    ['घी पौने दो किलो साढ़े तीन सौ', 'घी', 1.75, 'kg', null, 350],
  ];
  for (const [text, name, qty, unit, buy, sell] of cases) {
    it(`understands "${text}"`, () => {
      expect(parseItem(text)).toEqual({
        name, unit, qty: qty === null ? null : qty * 1000, buy: buy === null ? null : buy * 100, sell: sell === null ? null : sell * 100,
      });
    });
  }
});

describe('speaking many items', () => {
  const short = (...pieces: string[]) => parseItems(pieces).map((i) => [i.name, i.qty === null ? null : i.qty / 1000, i.unit, i.buy && i.buy / 100, i.sell && i.sell / 100]);
  const four = [['Sugar', 10, null, null, null], ['Rice', 15, null, null, null], ['Wheat', 20, null, null, null], ['Oil', 5, null, null, null]];
  const lists: [string[], unknown[][]][] = [
    [['Sugar 10, Rice 15, Wheat 20, Oil 5.'], four],
    [['sugar 10 rice 15 wheat 20 oil 5'], four],
    [['sugar ten and rice fifteen', 'wheat twenty', 'oil', 'five'], four],
    [['चीनी दस चावल पंद्रह किलो और तेल 5 लीटर'], [['चीनी', 10, null, null, null], ['चावल', 15, 'kg', null, null], ['तेल', 5, 'ltr', null, null]]],
    [['Sugar 10 kilo, buy 40, sell 45, rice 1,500 kg 50 60'], [['Sugar', 10, 'kg', 40, 45], ['Rice', 1500, 'kg', 50, 60]]],
    [['sugar 10 kilo', 'buy 40 sell 45 rice 15'], [['Sugar', 10, 'kg', 40, 45], ['Rice', 15, null, null, null]]],
    [['चीनी 10 किलो 40 में खरीदा 45 में बेचना है चावल 5'], [['चीनी', 10, 'kg', 40, 45], ['चावल', 5, null, null, null]]],
    [['10 kilo sugar 5 kilo rice'], [['Sugar', 10, 'kg', null, null], ['Rice', 5, 'kg', null, null]]],
    [['2 soap 5 oil 3 tata salt'], [['Soap', 2, null, null, null], ['Oil', 5, null, null, null], ['Tata salt', 3, null, null, null]]],
    [['Paracetamol 500 mg 10 strip Tata Salt 1 kg 20 packet sell 28'], [['Paracetamol 500 mg', 10, 'strip', null, null], ['Tata Salt 1 kg', 20, 'pkt', null, 28]]],
    [['sugar 10kg buy 40 sell 50 rice 15 kg buy 30 sell 38'], [['Sugar', 10, 'kg', 40, 50], ['Rice', 15, 'kg', 30, 38]]],
    [['चीनी 10 किलो खरीद 40 बेच 50 चावल 15 किलो खरीद 30 बेच 38'], [['चीनी', 10, 'kg', 40, 50], ['चावल', 15, 'kg', 30, 38]]],
    // Said quickly, "buy" and "sell" are often heard as other words.
    [['sugar 10 kg by 40 cell 50 rice 15 kg bye 30 sale 38'], [['Sugar', 10, 'kg', 40, 50], ['Rice', 15, 'kg', 30, 38]]],
    [['sugar 10 kg', 'by 40', 'cell 50'], [['Sugar', 10, 'kg', 40, 50]]],
    [['sugar', '10 kg', 'buy', '40', 'sell', '50'], [['Sugar', 10, 'kg', 40, 50]]],
    [['sugar 10 kg by', '40 cell', '50'], [['Sugar', 10, 'kg', 40, 50]]],
    [['sugar 10 kg by price 40 cell price 50'], [['Sugar', 10, 'kg', 40, 50]]],
    [['चीनी 10 किलो बाय 40 सेल 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['चीनी 10 किलो', 'बाय 40', 'सेल 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['चीनी 10 किलो बाइंग प्राइस 40 सेलिंग प्राइस 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['sugar 10 buy 40 sell 50 rice 15 buy 30 sell 38'], [['Sugar', 10, null, 40, 50], ['Rice', 15, null, 30, 38]]],
    [['sugar 10 kg by'], [['Sugar', 10, 'kg', null, null]]],
    [['sugar 10 kg by 40 cell'], [['Sugar', 10, 'kg', 40, null]]],
    [['चीनी 10 किलो खरीद 40 भेज 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['चीनी 10 किलो खरीद 40', 'बीच 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['चीनी 10 किलो करीब 40 बीज 50 चावल 5 किलो'], [['चीनी', 10, 'kg', 40, 50], ['चावल', 5, 'kg', null, null]]],
    [['चीनी 10 किलो बीज 5 किलो'], [['चीनी', 10, 'kg', null, null], ['बीज', 5, 'kg', null, null]]],
    // From a real phone: the first name was missed and the item was said again.
    [['10 किलो खरीद 40 भेज 50', 'चीनी 10 किलो खरीद 50', 'बीच 50'], [['चीनी', 10, 'kg', 50, 50]]],
    [['10 किलो', 'चीनी खरीद 40 बेच 50'], [['चीनी', 10, 'kg', 40, 50]]],
    [['cell 20 pencil 5'], [['Cell', 20, null, null, null], ['Pencil', 5, null, null, null]]],
    [['sugar 10 kg buy 40 sell 50 cell 20'], [['Sugar', 10, 'kg', 40, 50], ['Cell', 20, null, null, null]]],
    [['rice', 'wheat'], [['Rice', null, null, null, null], ['Wheat', null, null, null, null]]],
    [['10', ''], []],
  ];
  for (const [pieces, expected] of lists) it(`splits "${pieces.join(' | ')}"`, () => expect(short(...pieces)).toEqual(expected));

  it('treats an item said twice as one', () => {
    const rows = (...pieces: string[]) => joinRepeats(parseItems(pieces).map((item, i) => ({ item, indexes: [i] }))).map(({ item, indexes }) => [item.name, item.qty, item.buy, item.sell, indexes]);
    expect(rows('sugar 10 kg buy 40', 'rice 5', 'Sugar 12 kg sell 50')).toEqual([['Rice', 5000, null, null, [1]], ['Sugar', 12000, 4000, 5000, [0, 2]]]);
    expect(rows('soap 2 box', 'soap 5 pieces').length).toBe(2);
  });

  it('keeps pauses apart and drops what the phone repeats', () => {
    const said = (...all: [string, boolean][]) => heardPieces(all.map(([text, final]) => ({ text, final })));
    expect(said(['sugar 10', true], [' rice 15', true], [' wheat', false], [' 20', false])).toEqual(['sugar 10', 'rice 15', 'wheat 20']);
    expect(said(['sugar', true], ['sugar 10', true], ['sugar 10 rice', true])).toEqual(['sugar 10 rice']);
    expect(said(['Sugar 10kg', true], ['sugar 10 kg buy', true], ['sugar 10 kg, buy 40', true])).toEqual(['sugar 10 kg, buy 40']);
    expect(said(['', true])).toEqual([]);
  });

  describe('with known names', () => {
    const names = new Names(['Sugar', 'चीनी', 'Basmati Rice', 'बासमती चावल', 'Toor Dal', 'साबुन', 'Table', 'मेज', 'Cell']);
    const read = (...pieces: string[]) => parseItems(pieces, names).map((i) => [names.fix(i.name), i.qty && i.qty / 1000, i.buy && i.buy / 100, i.sell && i.sell / 100, !!i.guessed]);

    it('corrects spelling, and only suggests when a letter differs', () => {
      expect(names.fix('चिनी')).toBe('चीनी');
      expect(names.fix('बासमति चावल')).toBe('बासमती चावल');
      expect(names.fix('tur dal')).toBe('Toor dal');
      expect(names.fix('Shugar')).toBe('Shugar');
      expect(names.suggest('Shugar')).toBe('Sugar');
      expect(names.suggest('Basmati rise')).toBe('Basmati Rice');
      expect(names.suggest('Sugar')).toBeNull();
      expect(names.suggest('Notebook')).toBeNull();
      expect(new Names(['Kurta', 'Kurti']).suggest('Kurto')).toBeNull(); // two are equally close
    });

    it('guesses an unknown word between two prices, but not a known item', () => {
      expect(read('चीनी 10 किलो खरीद 40 भेट 50')).toEqual([['चीनी', 10, 40, 50, true]]);
      expect(read('चीनी 10 किलो खरीज 40 बेच 50')).toEqual([['चीनी', 10, 40, 50, true]]);
      expect(read('चीनी 10 किलो खरीद 40 मेज 5')).toEqual([['चीनी', 10, 40, null, false], ['मेज', 5, null, null, false]]);
      expect(read('sugar 10 kilo cell 20')).toEqual([['Sugar', 10, null, null, false], ['Cell', 20, null, null, false]]);
      expect(read('sugar 10 kilo buy 40 cell 50')).toEqual([['Sugar', 10, 40, 50, false]]);
      expect(read('sugar 10 kilo buy 40 bread 5')).toEqual([['Sugar', 10, 40, null, false], ['Bread', 5, null, null, false]]);
    });

    it('takes the version that makes sense', () => {
      const pick = (...choices: string[]) => pickBest(choices, [], names);
      expect(pick('chini 10 kilo buy 40 cellar 50', 'sugar 10 kilo buy 40 sell 50')).toBe('sugar 10 kilo buy 40 sell 50');
      expect(pick('sugar 10 kilo buy 40 sell 50', 'sugar 10 kilo buy 14 sell 50')).toBe('sugar 10 kilo buy 40 sell 50');
      expect(pick('sugar 10 notebook 5', 'sugar 10')).toBe('sugar 10 notebook 5');
      expect(pickBest(['भेंस 50', 'बेच 50'], ['चीनी 10 किलो खरीद 40'], names)).toBe('बेच 50');
      expect(pick('sugar 10')).toBe('sugar 10');
    });
  });

  describe('recording', () => {
    let mics: any[];
    beforeEach(() => {
      vi.useFakeTimers();
      mics = [];
      (window as any).SpeechRecognition = class {
        constructor() { mics.push(this); }
        start() { (this as any).onstart(); }
        stop() { (this as any).onend(); }
      };
    });
    afterEach(() => {
      vi.useRealTimers();
      delete (window as any).SpeechRecognition;
    });
    const hear = (text: string, isFinal = true) => mics.at(-1).onresult({ results: [Object.assign([{ transcript: text }], { isFinal })] });
    const on = () => ({ started: vi.fn(), heard: vi.fn(), failed: vi.fn() });

    it('goes on through pauses until it is stopped', async () => {
      const events = on();
      const dictation = dictate('en', events);
      hear('sugar 10');
      mics.at(-1).onend();
      for (let i = 0; i < 20; i++) { // long silences
        await vi.advanceTimersByTimeAsync(8000);
        mics.at(-1).onerror({ error: 'no-speech' });
        mics.at(-1).onend();
      }
      await vi.advanceTimersByTimeAsync(200);
      hear('rice 15', false);
      expect(events.heard).toHaveBeenLastCalledWith(['sugar 10', 'rice 15']);
      expect(events.started).toHaveBeenCalledTimes(1);
      const count = mics.length;
      await dictation.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(mics.length).toBe(count);
      expect(events.failed).not.toHaveBeenCalled();
    });

    it('offers all versions of finished words once', () => {
      const pick = vi.fn((choices: string[]) => choices[1]);
      const events = on();
      dictate('en', events, pick);
      const result = Object.assign([{ transcript: 'shoe girl 10' }, { transcript: 'sugar 10' }], { isFinal: true });
      for (let i = 0; i < 3; i++) mics.at(-1).onresult({ results: [result] });
      expect(events.heard).toHaveBeenLastCalledWith(['sugar 10']);
      expect(pick.mock.calls).toEqual([[['shoe girl 10', 'sugar 10'], []]]);
    });

    it('stops with a reason when the microphone cannot work', async () => {
      const blocked = on();
      dictate('hi', blocked);
      mics.at(-1).onerror({ error: 'not-allowed' });
      mics.at(-1).onend();
      await vi.advanceTimersByTimeAsync(5000);
      expect(blocked.failed.mock.calls).toEqual([['blocked']]);
      expect(mics.length).toBe(1);

      const broken = on();
      dictate('hi', broken);
      for (let i = 0; i < 5; i++) {
        mics.at(-1).onend();
        await vi.advanceTimersByTimeAsync(2000 * +(i === 4) + 100 + (i + 1) * 300);
      }
      expect(broken.failed.mock.calls).toEqual([['nothing']]);
    });
  });
});

describe('voice billing', () => {
  it('hears a single number as how many', () => {
    for (const [text, name, qty] of [['2 Maggi', 'Maggi', 2000], ['दो मैगी', 'मैगी', 2000], ['Maggi', 'Maggi', null], ['2 kilo sugar', 'Sugar', 2000]])
      expect(parseItem(text as string, true), text as string).toMatchObject({ name, qty, sell: null });
  });
  it('does not repeat words when the phone repeats itself', () => {
    expect(joinHeard(['sugar', 'sugar 10', 'Sugar 10 kilo'])).toBe('Sugar 10 kilo');
    expect(joinHeard(['sugar 10 kilo ', ' buy 40'])).toBe('sugar 10 kilo buy 40');
    expect(joinHeard([])).toBe('');
  });
});

describe('search', () => {
  const item = (name: string, name_hi = '', barcode = '') => ({ name, name_hi, barcode }) as Product;
  const items = [item('Brown Sugar'), item('Sugar', 'चीनी'), item('Salt', 'नमक', '8901'), item('Sugar Free')];
  it('finds by either language, any word order and barcode', () => {
    expect(searchProducts(items, 'sugar')[0].name).toBe('Sugar');
    expect(searchProducts(items, 'चीनी').map((p) => p.name)).toEqual(['Sugar']);
    expect(searchProducts(items, 'sug bro').map((p) => p.name)).toEqual(['Brown Sugar']);
    expect(searchProducts(items, '8901').map((p) => p.name)).toEqual(['Salt']);
    expect(searchProducts(items, 'xyz')).toEqual([]);
  });
});
