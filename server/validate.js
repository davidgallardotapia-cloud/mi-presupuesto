// Limpieza y validación de los datos que llegan del navegador.
// Mantiene exactamente los campos que usa index.html.

const MAX_AMOUNT = 9999999999;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const str = (v, max) => (v == null ? '' : String(v)).slice(0, max);
const int = (v, min, max) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

function validDate(s) {
  const m = DATE_RE.exec(String(s || ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const isId = (s) => typeof s === 'string' && ID_RE.test(s);
const isMonth = (s) => typeof s === 'string' && YM_RE.test(s);

/** Devuelve el movimiento limpio, o { error } si no es válido. */
function cleanMov(m, idFromUrl) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { error: 'Movimiento inválido.' };
  const id = idFromUrl ?? m.id;
  if (!isId(id)) return { error: 'id inválido.' };
  if (idFromUrl && m.id != null && m.id !== idFromUrl) return { error: 'El id no coincide con la URL.' };
  if (!['g', 'i', 'tr'].includes(m.t)) return { error: "t debe ser 'g', 'i' o 'tr'." };
  const a = Number(m.a);
  if (!Number.isInteger(a) || a < 0 || a > MAX_AMOUNT) return { error: 'a debe ser un monto entero en CLP.' };
  if (!validDate(m.d)) return { error: 'd debe ser una fecha YYYY-MM-DD.' };
  const re = isMonth(m.re) ? m.re : '';
  const pm = isMonth(m.pm) ? m.pm : '';
  const ts = Number.isFinite(Number(m.ts)) && Number(m.ts) > 0 ? Math.trunc(Number(m.ts)) : Date.now();
  return {
    mov: {
      id,
      t: m.t,
      a,
      c: str(m.c, 60),
      d: m.d,
      n: str(m.n, 200),
      acc: str(m.acc, 64),
      to: m.t === 'tr' ? str(m.to, 64) : '',
      fd: m.t === 'g' && m.fd !== m.acc ? str(m.fd, 64) : '',
      r: !!m.r,
      rq: int(m.rq, 0, 999),
      rt: int(m.rt, 0, 999),
      re,
      sid: str(m.sid || id, 64),
      pm,
      ts,
    },
  };
}

const ACCT_BOOL = ['main', 'sh', 'pc', 'tab', 'def'];
const KINDS = ['n', 'main', 'cc', 'sh', 'pc'];

function cleanAcct(a) {
  if (!a || typeof a !== 'object' || !isId(a.id)) return null;
  const o = { id: a.id, name: str(a.name, 40), ini: int(a.ini, -MAX_AMOUNT, MAX_AMOUNT) };
  if (KINDS.includes(a.kind)) o.kind = a.kind;
  for (const k of ACCT_BOOL) if (a[k] != null) o[k] = !!a[k];
  if (a.lim != null) o.lim = int(a.lim, 0, MAX_AMOUNT);
  if (a.cov != null) o.cov = int(a.cov, 0, 100);
  if (a.cie != null) o.cie = int(a.cie, 0, 31);
  if (a.pag != null) o.pag = int(a.pag, 0, 31);
  return o;
}

function cleanCats(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list.slice(0, 100)) {
    const s = str(c, 30).trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

// Formatos de cartola guardados por el importador: cómo leer las columnas de un banco,
// reconocido por la firma de su fila de encabezados. Solo estos campos, con límites.
const MAX_FORMATS = 20;
const COL = (v) => (v === undefined || v === null || v === '' ? -1 : int(v, -1, 199));

function cleanImportFormat(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const sig = str(f.sig, 300).trim();
  if (!sig) return null;
  const o = {
    sig,
    name: str(f.name, 40).trim(),
    hr: int(f.hr, 0, 199),
    date: COL(f.date),
    desc: COL(f.desc),
    amt: COL(f.amt),
    cargo: COL(f.cargo),
    abono: COL(f.abono),
    inv: !!f.inv,
  };
  // Debe poder leerse: fecha, descripción y un monto (con signo, o cargo y/o abono).
  if (o.date < 0 || o.desc < 0 || (o.amt < 0 && o.cargo < 0 && o.abono < 0)) return null;
  return o;
}

function cleanImportFormats(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, 100)) {
    const o = cleanImportFormat(f);
    if (o && !out.some((x) => x.sig === o.sig)) out.push(o);
    if (out.length >= MAX_FORMATS) break;
  }
  return out;
}

/** Ajustes: { cats: {g:[], i:[]}, accts: [...], importFormats?: [...] } */
function cleanSettings(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return { error: 'Ajustes inválidos.' };
  const cats = s.cats && typeof s.cats === 'object' ? s.cats : {};
  const accts = Array.isArray(s.accts) ? s.accts.slice(0, 50).map(cleanAcct).filter(Boolean) : [];
  const settings = { cats: { g: cleanCats(cats.g), i: cleanCats(cats.i) }, accts };
  if (Array.isArray(s.importFormats)) settings.importFormats = cleanImportFormats(s.importFormats);
  return { settings };
}

/** Topes: { categoria: monto } */
function cleanLimits(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return { error: 'Topes inválidos.' };
  const out = {};
  for (const [k, v] of Object.entries(l).slice(0, 200)) {
    const key = str(k, 30).trim();
    const n = int(v, 0, MAX_AMOUNT);
    if (key && n > 0) out[key] = n;
  }
  return { limits: out };
}

module.exports = { cleanMov, cleanSettings, cleanLimits, cleanImportFormats, isMonth, isId, MAX_FORMATS };
