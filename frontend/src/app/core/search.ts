import { Product } from './models';

const clean = (text: string) => text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}. ]+/gu, ' ');

/** Matches every typed word against both names and the barcode. Best matches first. */
export function searchProducts(products: Product[], query: string): Product[] {
  const terms = clean(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return products;
  const scored: { product: Product; score: number }[] = [];
  for (const product of products) {
    const text = ` ${clean(product.name)} ${clean(product.name_hi)}`;
    let score = 0;
    for (const term of terms) {
      if (text.includes(` ${term} `) || text.endsWith(` ${term}`)) score += 3;
      else if (text.includes(` ${term}`)) score += 2;
      else if (text.includes(term)) score += 1;
      else if (product.barcode.startsWith(term)) score += 1;
      else {
        score = -1;
        break;
      }
    }
    if (score >= 0) scored.push({ product, score: score + (text.startsWith(` ${terms[0]}`) ? 1 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score).map(({ product }) => product);
}
