// Lists phrases used in the shop and public screens that have no Hindi translation.
import { readFileSync, readdirSync } from 'node:fs';
const root = new URL('../frontend/src/app/', import.meta.url);
const text = ['shop', 'shared', 'public', 'core', '.'].flatMap((dir) =>
  readdirSync(new URL(`${dir}/`, root)).filter((f) => f.endsWith('.ts') && f !== 'hindi.ts' && !f.endsWith('.spec.ts')).map((f) => readFileSync(new URL(`${dir}/${f}`, root), 'utf8'))).join('\n');
const found = new Set();
const add = (s) => found.add(s.replace(/\\n/g, '\n').replace(/\\'/g, "'"));
for (const m of text.matchAll(/(?<![\w.$])t\(\s*(?:'((?:\\.|[^'\\])+)'|"([^"]+)")\s*[,)]/g)) add(m[1] ?? m[2]);
for (const m of text.matchAll(/\b(?:label|title|text|question): '((?:\\.|[^'\\])+)'/g)) add(m[1]);
for (const m of text.matchAll(/new (?:Api)?Error\((?:[^'()]*(?:'[a-z_]+', )?)'((?:\\.|[^'\\])+)'/g)) add(m[1]);
for (const m of text.matchAll(/\? t\('([^']+)'\) : t\('([^']+)'\)/g)) { add(m[1]); add(m[2]); }
const known = new Set([...readFileSync(new URL('core/hindi.ts', root), 'utf8').matchAll(/^\s+(?:'((?:\\.|[^'\\])*)'|"([^"]*)"|([\w]+)):/gm)].map((m) => (m[1] ?? m[2] ?? m[3]).replace(/\\n/g, '\n').replace(/\\'/g, "'")));
const missing = [...found].filter((s) => !known.has(s) && /[A-Za-z]{2}/.test(s) && !['error', 'no camera'].includes(s));
console.log(missing.join('\n'));
if (missing.length && process.argv.includes('--strict')) process.exit(1);
