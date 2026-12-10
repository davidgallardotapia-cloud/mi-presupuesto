const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL. Copia .env.example a .env y complétalo.');
  process.exit(1);
}

// DB_SCHEMA permite compartir una instancia de PostgreSQL con otra app (p. ej. Agendasmart):
// todas las tablas de Mi presupuesto viven en ese esquema y la conexión solo ve ese esquema.
const SCHEMA = process.env.DB_SCHEMA || '';
if (SCHEMA && !/^[a-z_][a-z0-9_]{0,62}$/.test(SCHEMA)) {
  console.error('DB_SCHEMA debe ser un nombre en minúsculas, por ejemplo: presupuesto');
  process.exit(1);
}

// pg lee sslmode desde la URL (p. ej. ?sslmode=require para conexiones externas).
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  // search_path solo con nuestro esquema: una tabla sin calificar nunca cae en public.
  ...(SCHEMA ? { options: `-c search_path=${SCHEMA}` } : {}),
});

const TABLES = ['users', 'movements', 'settings', 'limits'];

async function migrate() {
  if (SCHEMA) {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
    const { rows } = await pool.query('SELECT current_schema() AS s');
    if (rows[0].s !== SCHEMA) {
      throw new Error(`La conexión usa el esquema "${rows[0].s}" y no "${SCHEMA}". No arranco para no tocar tablas de otra app.`);
    }
  }
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  if (SCHEMA) {
    // Comprobación final: cada tabla que usa la app debe estar en nuestro esquema.
    const { rows } = await pool.query(
      `SELECT t, (SELECT n.nspname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = to_regclass(t)) AS ns
       FROM unnest($1::text[]) AS t`,
      [TABLES]
    );
    const wrong = rows.filter((r) => r.ns !== SCHEMA);
    if (wrong.length) throw new Error(`Tablas fuera del esquema ${SCHEMA}: ${wrong.map((r) => r.t).join(', ')}`);
  }
}

module.exports = { pool, migrate, SCHEMA };
