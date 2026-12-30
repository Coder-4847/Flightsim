import { createDecorContext, decorData } from './decorData.js';
import { sampleGrid } from './tileGrid.js';
import { zoneRows } from './zones.js';

// Sends world-building jobs to background workers. When workers are not available the same functions
// run on the page instead, one job per call, so callers only ever see promises.

export class WorldPool {
  constructor(map, opts) {
    this.map = map;
    this.opts = opts;
    this.jobs = new Map();
    this.nextId = 1;
    this.workers = [];
    this.dead = false;
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./worldWorker.js', import.meta.url), { type: 'module' });
        const rec = { w, load: 0 };
        w.onmessage = ({ data }) => this.#done(rec, data);
        w.onerror = (e) => { e.preventDefault?.(); this.#fallback(e.message); };
        this.workers.push(rec);
        this.#send(rec, { type: 'map', mapId: map.id, opts });
      }
    } catch (e) { this.#fallback(e?.message); }
  }

  get size() { return Math.max(1, this.workers.length); }
  /** Jobs handed out and not yet answered. */
  get inFlight() { return this.jobs.size; }

  #send(rec, msg) {
    const id = this.nextId++;
    rec.load++;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, msg, rec });
      rec.w.postMessage({ ...msg, id });
    });
  }

  #done(rec, { id, result, error }) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    rec.load--;
    if (error) { console.error('World worker:', error); job.reject(new Error(error)); } else job.resolve(result);
  }

  /** Workers failed: finish the open jobs here and carry on without them. */
  #fallback(why) {
    if (this.dead) return;
    if (this.workers.length) console.warn('World workers unavailable, building on the page.', why ?? '');
    const open = [...this.jobs.values()];
    this.jobs.clear();
    this.workers.forEach((r) => r.w.terminate());
    this.workers = [];
    for (const j of open) { if (j.msg.type === 'map') j.resolve(true); else this.#local(j.msg).then(j.resolve, j.reject); }
  }

  async #local(m) {
    await new Promise((r) => setTimeout(r, 0));
    this.ctx ??= createDecorContext(this.map, this.opts);
    if (m.type === 'grid') return sampleGrid(this.map.hf, m.node, m.seg);
    if (m.type === 'decor') return decorData(m.tile, this.ctx);
    return zoneRows(this.map, this.ctx.zones, m.n, m.from, m.to);
  }

  run(msg) {
    if (!this.workers.length) return this.#local(msg);
    let best = this.workers[0];
    for (const r of this.workers) if (r.load < best.load) best = r;
    return this.#send(best, msg);
  }

  dispose() {
    this.dead = true;
    this.workers.forEach((r) => r.w.terminate());
    this.workers = [];
    this.jobs.clear();
  }
}
