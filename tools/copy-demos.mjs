// Adds exercise demos to public/demos/ from a local checkout of the Apex Training library. It copies them,
// so the two apps stay separate. Usage: node tools/copy-demos.mjs <apextraining folder> "Library move" ["Library move" …]
// A plan then points its own move names at these with plan.demos (see the top of public/plan.js).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';

const [src, ...names] = process.argv.slice(2);
if (!src || !names.length) { console.error('Usage: node tools/copy-demos.mjs <apextraining folder> "Library move" …'); process.exit(1); }
const dst = new URL('../public/demos/', import.meta.url).pathname;
const lib = JSON.parse(readFileSync(`${src}/site/data/exercises.json`, 'utf8')).exercises;
const by = Object.fromEntries(lib.map((e) => [e.name, e]));
let moves = {};
try { moves = JSON.parse(readFileSync(`${dst}library.json`, 'utf8')).moves; } catch { /* first run */ }
mkdirSync(dst, { recursive: true });
const missing = [];
for (const name of names) {
  const e = by[name];
  if (!e?.image) { missing.push(name); continue; }
  const file = e.image.split('/').pop();
  if (!existsSync(`${dst}${file}`)) copyFileSync(`${src}/site/${e.image}`, `${dst}${file}`);
  moves[name] = { how: e.summary, points: e.key_points, muscles: e.muscles, image: `demos/${file}` };
}
const sorted = Object.fromEntries(Object.entries(moves).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(`${dst}library.json`, `${JSON.stringify({ moves: sorted }, null, 1)}\n`);
console.log(`${Object.keys(sorted).length} demos in public/demos.${missing.length ? ` Not in the library: ${missing.join(', ')}` : ''}`);
