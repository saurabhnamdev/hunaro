/** Item names the app already knows, used to check what the phone heard. */

const split = (text: string) => text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** Spellings that sound the same get the same key: "चिनी" and "चीनी", "ata" and "atta". */
export function soundKey(word: string): string {
  return word.toLowerCase().normalize('NFD')
    .replace(/[\u093c\u0901\u0902]/g, '') // nukta and nasal dots
    .replace(/ई/g, 'इ').replace(/ी/g, 'ि').replace(/ऊ/g, 'उ').replace(/ू/g, 'ु').replace(/ै/g, 'े').replace(/ौ/g, 'ो')
    .replace(/[शष]/g, 'स').replace(/([क-ह])्\1/g, '$1')
    .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ph/g, 'f').replace(/([a-z])\1/g, '$1');
}

/** How many letters must change to turn one word into the other. */
export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

export class Names {
  private readonly words = new Set<string>();
  /** Sound to word. Null when several known words sound the same. */
  private readonly sounds = new Map<string, string | null>();
  private readonly full = new Map<string, string>();

  constructor(names: string[]) {
    for (const name of names) {
      const words = split(name);
      if (!words.length) continue;
      this.full.set(soundKey(words.join(' ')), name.trim());
      for (const word of words) {
        if (this.words.has(word)) continue;
        this.words.add(word);
        const key = soundKey(word);
        this.sounds.set(key, this.sounds.has(key) ? null : word);
      }
    }
  }

  has(word: string): boolean {
    return this.words.has(word.toLowerCase().normalize('NFC'));
  }

  /** Every word appears in some known name. */
  knows(name: string): boolean {
    const words = split(name);
    return words.length > 0 && words.every((word) => this.words.has(word));
  }

  /** Corrects words that only differ in spelling from a known one. */
  fix(name: string): string {
    return name.split(' ').map((word, index) => {
      if (word.length < 3 || !/^[\p{L}\p{M}]+$/u.test(word) || this.has(word)) return word;
      const known = this.sounds.get(soundKey(word));
      return !known ? word : index ? known : known.charAt(0).toUpperCase() + known.slice(1);
    }).join(' ');
  }

  /** The one known name that is a letter or two away, or null. */
  suggest(name: string): string | null {
    if (this.knows(name)) return null;
    const key = soundKey(split(name).join(' '));
    const limit = key.length < 4 ? 0 : key.length < 8 ? 1 : 2;
    let best = limit + 1;
    let found: string | null = null;
    for (const [other, text] of this.full) {
      if (Math.abs(other.length - key.length) > limit) continue;
      const far = distance(key, other);
      if (far < best) [best, found] = [far, text];
      else if (far === best) found = null;
    }
    return best <= limit ? found : null;
  }
}
