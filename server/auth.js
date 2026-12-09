const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { pool } = require('./db');

const COOKIE = 'pp_sess';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32) {
  console.error('Falta JWT_SECRET (mínimo 32 caracteres). Revisa .env.example.');
  process.exit(1);
}
// Secure siempre en producción. En local (http://localhost) se puede desactivar con COOKIE_SECURE=false.
const SECURE = process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE !== 'false' : process.env.NODE_ENV === 'production';
const cookieOpts = { httpOnly: true, secure: SECURE, sameSite: 'lax', path: '/' };

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
// Hash de relleno para que un correo inexistente tarde lo mismo que una contraseña errónea.
const DUMMY_HASH = bcrypt.hashSync('relleno-para-tiempo-constante', 10);

function setSession(res, uid) {
  const token = jwt.sign({ uid: String(uid) }, SECRET, { algorithm: 'HS256', expiresIn: '30d' });
  res.cookie(COOKIE, token, { ...cookieOpts, maxAge: MAX_AGE_MS });
}

function clearSession(res) {
  res.clearCookie(COOKIE, cookieOpts);
}

/** Exige sesión válida y que el usuario siga existiendo. Deja req.uid. */
async function requireUser(req, res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return res.status(401).json({ error: 'No has iniciado sesión.' });
  let payload;
  try {
    payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  } catch {
    clearSession(res);
    return res.status(401).json({ error: 'Tu sesión expiró. Inicia sesión de nuevo.' });
  }
  try {
    const { rows } = await pool.query('SELECT id, email FROM users WHERE id = $1', [payload.uid]);
    if (!rows.length) {
      clearSession(res);
      return res.status(401).json({ error: 'La cuenta ya no existe.' });
    }
    req.uid = rows[0].id;
    req.email = rows[0].email;
    next();
  } catch (e) {
    next(e);
  }
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.' },
});
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados registros desde esta conexión. Inténtalo más tarde.' },
});

function readCreds(body) {
  const email = String((body && body.email) || '').trim().toLowerCase();
  const password = String((body && body.password) || '');
  return { email, password };
}

const router = express.Router();

router.post('/register', registerLimiter, async (req, res, next) => {
  const { email, password } = readCreds(req.body);
  if (!EMAIL_RE.test(email) || email.length > 254) return res.status(400).json({ error: 'Escribe un correo válido.' });
  if (password.length < 8) return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres.' });
  if (password.length > 72) return res.status(400).json({ error: 'La contraseña puede tener como máximo 72 caracteres.' });
  try {
    const hash = await bcrypt.hash(password, 12);
    const { rows } = await pool.query(
      'INSERT INTO users (email, pass_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, email',
      [email, hash]
    );
    if (!rows.length) return res.status(409).json({ error: 'Ya existe una cuenta con ese correo. Inicia sesión.' });
    setSession(res, rows[0].id);
    res.status(201).json({ email: rows[0].email });
  } catch (e) {
    next(e);
  }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  const { email, password } = readCreds(req.body);
  try {
    const { rows } = await pool.query('SELECT id, email, pass_hash FROM users WHERE lower(email) = $1', [email]);
    const ok = await bcrypt.compare(password, rows.length ? rows[0].pass_hash : DUMMY_HASH);
    if (!rows.length || !ok) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    setSession(res, rows[0].id);
    res.json({ email: rows[0].email });
  } catch (e) {
    next(e);
  }
});

router.post('/logout', (req, res) => {
  clearSession(res);
  res.status(204).end();
});

module.exports = { router, requireUser, clearSession, loginLimiter };
