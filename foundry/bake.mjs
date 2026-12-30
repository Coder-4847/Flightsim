// node foundry/bake.mjs [ids...] : build aircraft and write public/airframes/<id>.<level>.bin
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
const dir = new URL('./aircraft/', import.meta.url); const out = new URL('../public/airframes/', import.meta.url); mkdirSync(out, { recursive: true });
const all = readdirSync(dir).filter((f) => f.endsWith('.js') && !f.startsWith('_')).map((f) => f.slice(0, -3)); const ids = process.argv.slice(2).length ? process.argv.slice(2) : all;
for (const id of ids) {
  const t = Date.now(); const { default: make } = await import(new URL(`${id}.js`, dir)); const list = [make()].flat();
  for (const a of list) { a.build(); const files = await a.write(); files.forEach((f, k) => writeFileSync(new URL(`${a.id}.${k}.bin`, out), f.data)); console.log(a.id, files.map((f) => `${(f.data.length / 1024).toFixed(0)}k ${f.tris}t ${f.draws}d`).join(' | '), `${((Date.now() - t) / 1000).toFixed(1)}s`, `ppm ${(a.ppm * 4096).toFixed(0)}`, a.log.filter((l) => !l.startsWith('built')).join('; ')); }
}
