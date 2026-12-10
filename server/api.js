const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('./db');
const { requireUser, clearSession, loginLimiter } = require('./auth');
const { cleanMov, cleanSettings, cleanLimits, cleanImportFormats, isMonth, isId } = require('./validate');

// Todas las consultas de este archivo filtran por user_id = req.uid.
const router = express.Router();
router.use(requireUser);

const MOV_COLS = `id, t, a::float8 AS a, c, to_char(d, 'YYYY-MM-DD') AS d, n, acc, "to", r, rq, rt, re, sid, pm, ts::float8 AS ts, fd`;

const UPSERT = `
  INSERT INTO movements (user_id, id, t, a, c, d, n, acc, "to", r, rq, rt, re, sid, pm, ts, mk, fd)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
  ON CONFLICT (user_id, id) DO UPDATE SET
    t = EXCLUDED.t, a = EXCLUDED.a, c = EXCLUDED.c, d = EXCLUDED.d, n = EXCLUDED.n,
    acc = EXCLUDED.acc, "to" = EXCLUDED."to", r = EXCLUDED.r, rq = EXCLUDED.rq, rt = EXCLUDED.rt,
    re = EXCLUDED.re, sid = EXCLUDED.sid, pm = EXCLUDED.pm, ts = EXCLUDED.ts, mk = EXCLUDED.mk, fd = EXCLUDED.fd, updated_at = now()
  RETURNING ${MOV_COLS}, (xmax = 0) AS created`;
const INSERT_IF_MISSING = `
  INSERT INTO movements (user_id, id, t, a, c, d, n, acc, "to", r, rq, rt, re, sid, pm, ts, mk, fd)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
  ON CONFLICT (user_id, id) DO NOTHING`;
const params = (uid, m) => [uid, m.id, m.t, m.a, m.c, m.d, m.n, m.acc, m.to, m.r, m.rq, m.rt, m.re, m.sid, m.pm, m.ts, m.pm || m.d.slice(0, 7), m.fd || ''];
const rowOut = ({ created, ...m }) => m;

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function readDoc(table, uid) {
  const { rows } = await pool.query(`SELECT data FROM ${table} WHERE user_id = $1`, [uid]);
  return rows.length ? rows[0].data : null;
}
async function writeDoc(client, table, uid, data) {
  await client.query(
    `INSERT INTO ${table} (user_id, data) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [uid, JSON.stringify(data)]
  );
}

// ---- cuenta ----
router.get('/me', (req, res) => res.json({ email: req.email }));

router.delete('/account', loginLimiter, wrap(async (req, res) => {
  const password = String((req.body && req.body.password) || '');
  const { rows } = await pool.query('SELECT pass_hash FROM users WHERE id = $1', [req.uid]);
  if (!rows.length || !(await bcrypt.compare(password, rows[0].pass_hash))) {
    return res.status(403).json({ error: 'La contraseña no es correcta.' });
  }
  // movements, settings y limits se borran en cascada.
  await pool.query('DELETE FROM users WHERE id = $1', [req.uid]);
  clearSession(res);
  res.status(204).end();
}));

// ---- ajustes y topes ----
router.get('/settings', wrap(async (req, res) => res.json(await readDoc('settings', req.uid))));
router.put('/settings', wrap(async (req, res) => {
  const { settings, error } = cleanSettings(req.body);
  if (error) return res.status(400).json({ error });
  await writeDoc(pool, 'settings', req.uid, settings);
  res.json(settings);
}));

router.get('/limits', wrap(async (req, res) => res.json((await readDoc('limits', req.uid)) || {})));
router.put('/limits', wrap(async (req, res) => {
  const { limits, error } = cleanLimits(req.body);
  if (error) return res.status(400).json({ error });
  await writeDoc(pool, 'limits', req.uid, limits);
  res.json(limits);
}));

// ---- movimientos ----
router.get('/movs', wrap(async (req, res) => {
  const { month } = req.query;
  if (month !== undefined && !isMonth(month)) return res.status(400).json({ error: 'month debe ser YYYY-MM.' });
  const { rows } = month
    ? await pool.query(`SELECT ${MOV_COLS} FROM movements WHERE user_id = $1 AND mk = $2 ORDER BY d, ts`, [req.uid, month])
    : await pool.query(`SELECT ${MOV_COLS} FROM movements WHERE user_id = $1 ORDER BY d, ts`, [req.uid]);
  res.json(rows);
}));

router.post('/movs', wrap(async (req, res) => {
  const { mov, error } = cleanMov(req.body);
  if (error) return res.status(400).json({ error });
  const { rows } = await pool.query(`${INSERT_IF_MISSING} RETURNING ${MOV_COLS}`, params(req.uid, mov));
  if (!rows.length) return res.status(409).json({ error: 'Ya existe un movimiento con ese id. Usa PUT para editarlo.' });
  res.status(201).json(rows[0]);
}));

// PUT crea o reemplaza: es idempotente, así la cola sin conexión puede reintentar sin duplicar.
router.put('/movs/:id', wrap(async (req, res) => {
  const { mov, error } = cleanMov(req.body, req.params.id);
  if (error) return res.status(400).json({ error });
  const { rows } = await pool.query(UPSERT, params(req.uid, mov));
  res.status(rows[0].created ? 201 : 200).json(rowOut(rows[0]));
}));

router.delete('/movs/:id', wrap(async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'id inválido.' });
  await pool.query('DELETE FROM movements WHERE user_id = $1 AND id = $2', [req.uid, req.params.id]);
  res.status(204).end(); // idempotente: borrar algo que no existe no es un error
}));

// ---- respaldo ----
router.get('/export', wrap(async (req, res) => {
  const [movs, ajustes, topes] = await Promise.all([
    pool.query(`SELECT ${MOV_COLS} FROM movements WHERE user_id = $1 ORDER BY d, ts`, [req.uid]).then((r) => r.rows),
    readDoc('settings', req.uid),
    readDoc('limits', req.uid),
  ]);
  const body = { app: 'mi-presupuesto', version: 1, exportado: new Date().toISOString(), movs, ajustes: ajustes || { cats: { g: [], i: [] }, accts: [] }, topes: topes || {} };
  const day = new Date().toISOString().slice(0, 10);
  res.set('Content-Disposition', `attachment; filename="respaldo-presupuesto-${day}.json"`);
  res.json(body);
}));

// Agrega solo lo que falta: movimientos por id, cuentas por id, categorías y topes por nombre.
router.post('/import', wrap(async (req, res) => {
  const b = req.body;
  if (!b || typeof b !== 'object' || !Array.isArray(b.movs)) {
    return res.status(400).json({ error: 'Ese archivo no es un respaldo de esta app.' });
  }
  if (b.movs.length > 50000) return res.status(413).json({ error: 'El respaldo es demasiado grande.' });
  const movs = [];
  let skipped = 0;
  for (const m of b.movs) {
    const r = cleanMov(m);
    if (r.error) skipped++;
    else movs.push(r.mov);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let added = 0;
    for (const m of movs) {
      const r = await client.query(INSERT_IF_MISSING, params(req.uid, m));
      added += r.rowCount;
    }
    let acctsAdded = 0;
    if (b.ajustes && typeof b.ajustes === 'object') {
      const incoming = cleanSettings(b.ajustes).settings;
      const cur = (await client.query('SELECT data FROM settings WHERE user_id = $1 FOR UPDATE', [req.uid])).rows[0];
      const have = cleanSettings(cur ? cur.data : {}).settings;
      const ids = new Set(have.accts.map((a) => a.id));
      const newAccts = incoming.accts.filter((a) => !ids.has(a.id));
      acctsAdded = newAccts.length;
      const merged = {
        cats: {
          g: have.cats.g.concat(incoming.cats.g.filter((c) => !have.cats.g.includes(c))),
          i: have.cats.i.concat(incoming.cats.i.filter((c) => !have.cats.i.includes(c))),
        },
        accts: have.accts.concat(newAccts),
      };
      // Formatos de cartola: se conservan los actuales y se agregan los del respaldo que falten.
      if (have.importFormats || incoming.importFormats) {
        merged.importFormats = cleanImportFormats((have.importFormats || []).concat(incoming.importFormats || []));
      }
      await writeDoc(client, 'settings', req.uid, merged);
    }
    if (b.topes && typeof b.topes === 'object') {
      const incoming = cleanLimits(b.topes).limits;
      const cur = (await client.query('SELECT data FROM limits WHERE user_id = $1 FOR UPDATE', [req.uid])).rows[0];
      const have = cur ? cleanLimits(cur.data).limits : {};
      await writeDoc(client, 'limits', req.uid, { ...incoming, ...have });
    }
    await client.query('COMMIT');
    res.json({ added, already: movs.length - added, skipped, acctsAdded });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

module.exports = router;
