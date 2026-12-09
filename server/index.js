const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { migrate } = require('./db');
const auth = require('./auth');
const api = require('./api');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');

app.disable('x-powered-by');
app.set('trust proxy', 1); // Render pone un proxy delante: la IP real viene en X-Forwarded-For

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // index.html lleva su script y estilos en línea, como el original.
        scriptSrc: ["'self'", "'unsafe-inline'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---- API ----
const jsonSmall = express.json({ limit: '1mb' });
const jsonBig = express.json({ limit: '10mb' });
app.use('/api', (req, res, next) => (req.path === '/import' ? jsonBig : jsonSmall)(req, res, next));
app.use('/api', cookieParser());
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  // Defensa CSRF adicional a SameSite=Lax: solo JSON y, si viene Origin, del mismo sitio.
  const origin = req.get('origin');
  if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
    return res.status(403).json({ error: 'Origen no permitido.' });
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Se espera JSON.' });
  }
  next();
});
app.use('/api/auth', auth.router);
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'No existe.' }));

// ---- frontend estático (mismo dominio, sin CORS) ----
app.use(
  express.static(PUBLIC, {
    setHeaders(res, file) {
      const name = path.basename(file);
      if (name === 'index.html' || name === 'sw.js' || name.endsWith('.webmanifest')) {
        res.set('Cache-Control', 'no-cache');
      } else {
        res.set('Cache-Control', 'public, max-age=604800');
      }
    },
  })
);
app.get('/{*path}', (req, res) => res.sendFile(path.join(PUBLIC, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } }));

// ---- errores ----
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Los datos enviados son demasiado grandes.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  console.error(err);
  res.status(500).json({ error: 'Error del servidor. Inténtalo de nuevo.' });
});

migrate()
  .then(() => app.listen(PORT, () => console.log(`Mi presupuesto escuchando en http://localhost:${PORT}`)))
  .catch((e) => {
    console.error('No se pudo preparar la base de datos:', e.message);
    process.exit(1);
  });
