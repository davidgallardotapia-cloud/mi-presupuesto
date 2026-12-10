-- Esquema de Mi presupuesto. Se aplica al arrancar el servidor (idempotente).

CREATE TABLE IF NOT EXISTS users (
  id          BIGSERIAL PRIMARY KEY,
  email       TEXT NOT NULL,
  pass_hash   TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));

-- Un movimiento por fila. Los nombres de columna son los mismos campos
-- que usa index.html, para que los respaldos se importen sin traducción.
CREATE TABLE IF NOT EXISTS movements (
  user_id  BIGINT  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id       TEXT    NOT NULL,
  t        TEXT    NOT NULL CHECK (t IN ('g', 'i', 'tr')),
  a        BIGINT  NOT NULL CHECK (a >= 0),
  c        TEXT    NOT NULL DEFAULT '',
  d        DATE    NOT NULL,
  n        TEXT    NOT NULL DEFAULT '',
  acc      TEXT    NOT NULL DEFAULT '',
  "to"     TEXT    NOT NULL DEFAULT '',
  r        BOOLEAN NOT NULL DEFAULT false,
  rq       INTEGER NOT NULL DEFAULT 0,
  rt       INTEGER NOT NULL DEFAULT 0,
  re       TEXT    NOT NULL DEFAULT '',
  sid      TEXT    NOT NULL DEFAULT '',
  pm       TEXT    NOT NULL DEFAULT '',
  ts       BIGINT  NOT NULL DEFAULT 0,
  -- Mes en que cuenta el movimiento (pm si existe, si no el mes de la fecha). Lo calcula el servidor.
  mk       TEXT    NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS movements_user_month ON movements (user_id, mk);
-- fd: cuenta compartida que paga el gasto (se descuenta de ella y no cuenta para el tope de la tarjeta).
ALTER TABLE movements ADD COLUMN IF NOT EXISTS fd TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS settings (
  user_id    BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       JSONB  NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS limits (
  user_id    BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data       JSONB  NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
