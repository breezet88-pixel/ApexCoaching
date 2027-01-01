// A stand-in for Cloudflare D1 on Node's built-in SQLite, for tests and the local dev server.
// It covers what worker/index.js uses: prepare().bind().first()/all()/run() and batch().
import { DatabaseSync } from 'node:sqlite';

export function d1(path = ':memory:') {
  const db = new DatabaseSync(path);
  const plain = (r) => (r ? { ...r } : null);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first(col) { const r = plain(db.prepare(sql).get(...args)); return r && col ? r[col] : r; },
    async all() { return { success: true, results: db.prepare(sql).all(...args).map(plain) }; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } }; },
  });
  return {
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    raw: db,
  };
}
