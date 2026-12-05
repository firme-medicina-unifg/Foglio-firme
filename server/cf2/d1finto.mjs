// D1 finto sopra node:sqlite (per le prove)
import { DatabaseSync } from 'node:sqlite';
export function d1(path = ':memory:') {
  const db = new DatabaseSync(path);
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async first() { return db.prepare(sql).get(...args) || null; },
    _x() { return db.prepare(sql).run(...args); }
  });
  return { prepare: sql => stmt(sql), async batch(l) { db.exec('BEGIN'); try { const r = l.map(s => s._x()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }, _db: db };
}
