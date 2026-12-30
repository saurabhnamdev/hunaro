import vectors from '../../../../docs/bill-vectors.json';
import { computeBill } from './billing';
import { cleanPhone, financialYear, money, newId, newToken, paiseText, plain, toMilli, toPaise } from './format';
import { Product } from './models';
import { searchProducts } from './search';
import { joinHeard, parseItem } from './voice';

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
