// Lector de cartolas bancarias (CSV, y filas ya leídas desde Excel con SheetJS).
// Sin IA y sin servidor: todo corre en el navegador. También se carga en Node para las pruebas.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Cartola = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_ROWS = 5000;

  // ---------- texto ----------
  const norm = (s) =>
    String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[ \s]+/g, ' ')
      .trim();

  /** Decodifica bytes de un CSV: UTF-8 si es válido, si no Latin-1 (Windows-1252). */
  function decodeText(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
    return text.replace(/^﻿/, '');
  }

  // ---------- CSV ----------
  function splitCSV(text, sep) {
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') q = true;
      else if (ch === sep) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
        if (rows.length >= MAX_ROWS) return rows;
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /** Elige el separador (; , o tabulador) que arma más filas con el mismo número de columnas. */
  function detectSep(text) {
    const sample = text.split(/\r?\n/).slice(0, 60).join('\n');
    let best = ';', bestScore = -1;
    for (const sep of [';', ',', '\t']) {
      const rows = splitCSV(sample, sep).filter((r) => r.length > 1);
      if (!rows.length) continue;
      const counts = {};
      for (const r of rows) counts[r.length] = (counts[r.length] || 0) + 1;
      const [cols, n] = Object.entries(counts).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      const score = n * 10 + +cols;
      if (score > bestScore) { bestScore = score; best = sep; }
    }
    return best;
  }

  function parseCSV(text) {
    return splitCSV(text, detectSep(text)).map((r) => r.map((c) => c.trim()));
  }

  // ---------- montos ----------
  /** "$ 1.234.567", "-12.990", "(5.000)", "1.234,50", 1234 → entero en pesos (con signo) o null. */
  function parseAmount(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
    let s = String(v).replace(/[ \s]/g, '').replace(/\$|clp|pesos/gi, '');
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/^-/.test(s)) { neg = true; s = s.slice(1); }
    if (/-$/.test(s)) { neg = true; s = s.slice(0, -1); }
    if (/^\+/.test(s)) s = s.slice(1);
    if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
    const lastDot = s.lastIndexOf('.'), lastCom = s.lastIndexOf(',');
    let n;
    if (lastDot >= 0 && lastCom >= 0) {
      // El último separador es el decimal.
      n = lastCom > lastDot ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(/,/g, ''));
    } else if (lastCom >= 0) {
      n = /^\d{1,3}(,\d{3})+$/.test(s) ? Number(s.replace(/,/g, '')) : Number(s.replace(',', '.'));
    } else if (lastDot >= 0) {
      n = /^\d{1,3}(\.\d{3})+$/.test(s) ? Number(s.replace(/\./g, '')) : Number(s);
    } else n = Number(s);
    if (!Number.isFinite(n)) return null;
    return Math.round(neg ? -n : n);
  }

  // ---------- fechas ----------
  const pad = (n) => String(n).padStart(2, '0');
  function ymd(y, m, d) {
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    if (y < 1990 || y > 2100) return null;
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  /** dd/mm/aaaa, dd-mm-aaaa, dd.mm.aa, aaaa-mm-dd, fecha serial de Excel o Date → 'YYYY-MM-DD' o null. */
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return isNaN(v) ? null : ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
    if (typeof v === 'number') {
      // Serial de Excel (sistema 1900): días desde 1899-12-30.
      if (v < 25000 || v > 80000) return null;
      const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5);
      return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    const s = String(v).trim();
    let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T])/.exec(s);
    if (m) return ymd(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:$|\s)/.exec(s);
    if (m) return ymd(+m[3], +m[2], +m[1]);
    if (/^\d{5}(\.\d+)?$/.test(s)) return parseDate(Number(s));
    return null;
  }

  // ---------- encabezados ----------
  const ROLES = {
    date: /^(fecha|fec\b|fecha (de )?(operacion|transaccion|movimiento|mov|compra|cargo|abono|contable))|^dia$/,
    desc: /descripcion|detalle|glosa|concepto|^movimiento|comercio|^transaccion|referencia/,
    cargo: /cargo|debito|^giros?\b|retiro|egreso/,
    abono: /abono|credito|deposito|^ingreso/,
    amt: /^(monto|importe|valor|cantidad)/,
    saldo: /saldo/,
    doc: /documento|operacion|^n ?[°ºo]|^nro|^numero|serie/,
  };
  function cellRoles(cell) {
    const c = norm(cell).replace(/[:.]+$/, '');
    if (!c || c.length > 40) return [];
    const out = [];
    for (const [r, re] of Object.entries(ROLES)) if (re.test(c)) out.push(r);
    // "Monto cargo"/"Monto abono": cuenta como cargo/abono, no como monto con signo.
    if (out.includes('amt') && (out.includes('cargo') || out.includes('abono'))) out.splice(out.indexOf('amt'), 1);
    if (out.includes('date') && out.length > 1) return ['date'];
    if (out.includes('saldo')) return ['saldo'];
    return out;
  }

  /** Índice de la primera fila que parece encabezado (fecha + descripción o monto), o -1. */
  function findHeader(rows) {
    for (let i = 0; i < Math.min(rows.length, 60); i++) {
      const roles = new Set();
      for (const cell of rows[i] || []) for (const r of cellRoles(cell)) roles.add(r);
      if (roles.has('date') && (roles.has('desc') || roles.has('amt') || roles.has('cargo') || roles.has('abono')) && roles.size >= 2) return i;
    }
    return -1;
  }

  /** Asigna columnas a partir de la fila de encabezados. */
  function mapHeader(header) {
    const map = { date: -1, desc: -1, amt: -1, cargo: -1, abono: -1 };
    (header || []).forEach((cell, i) => {
      for (const r of cellRoles(cell)) if (r in map && map[r] < 0) map[r] = i;
    });
    return map;
  }

  const signature = (header) =>
    (header || []).map(norm).filter(Boolean).join('|').slice(0, 300);

  // ---------- filas ----------
  const SKIP_ROW = /^(saldo|total|totales|subtotal|sub total|resumen|monto total|cargos? total|abonos? total)\b/;

  function cellText(row, i) {
    return i >= 0 && row && row[i] != null ? String(row[i]).trim() : '';
  }

  /** Lee los movimientos bajo la fila de encabezados con la asignación dada. */
  function extract(rows, f) {
    const out = [];
    let skipped = 0;
    for (let i = f.hr + 1; i < rows.length && out.length < MAX_ROWS; i++) {
      const row = rows[i] || [];
      if (!row.some((c) => String(c ?? '').trim() !== '')) continue;
      const desc = cellText(row, f.desc).replace(/\s+/g, ' ');
      const first = norm(row.find((c) => String(c ?? '').trim() !== ''));
      if (SKIP_ROW.test(norm(desc)) || SKIP_ROW.test(first)) { skipped++; continue; }
      const d = parseDate(row[f.date]);
      let amount = null;
      if (f.amt >= 0) {
        amount = parseAmount(row[f.amt]);
        if (amount != null && f.inv) amount = -amount;
      } else {
        const c = f.cargo >= 0 ? parseAmount(row[f.cargo]) : null;
        const a = f.abono >= 0 ? parseAmount(row[f.abono]) : null;
        if (c) amount = -Math.abs(c);
        else if (a) amount = Math.abs(a);
      }
      if (!d || !amount) { skipped++; continue; }
      out.push({ d, n: desc || 'Movimiento', amount });
    }
    return { items: out, skipped };
  }

  /**
   * Analiza las filas de una hoja. formats: los guardados en settings.importFormats.
   * Devuelve { format, confident, known, header, items, skipped }.
   */
  function analyze(rows, formats) {
    rows = (rows || []).slice(0, MAX_ROWS);
    const hr = findHeader(rows);
    const header = hr >= 0 ? rows[hr] : [];
    const sig = hr >= 0 ? signature(header) : '';
    const saved = sig && (formats || []).find((x) => x.sig === sig);
    if (saved) {
      const format = { ...saved, hr };
      return { format, confident: true, known: true, header, ...extract(rows, format) };
    }
    const map = hr >= 0 ? mapHeader(header) : { date: -1, desc: -1, amt: -1, cargo: -1, abono: -1 };
    if (map.amt >= 0 && (map.cargo >= 0 || map.abono >= 0)) map.amt = -1; // preferir cargo/abono
    const format = { sig, name: '', hr: Math.max(0, hr), inv: false, ...map };
    const hasAmount = map.amt >= 0 || (map.cargo >= 0 && map.abono >= 0);
    const res = hr >= 0 && map.date >= 0 && map.desc >= 0 && (map.amt >= 0 || map.cargo >= 0 || map.abono >= 0)
      ? extract(rows, format) : { items: [], skipped: 0 };
    const total = res.items.length + res.skipped;
    const confident = hr >= 0 && map.date >= 0 && map.desc >= 0 && hasAmount && res.items.length > 0 && res.items.length / Math.max(1, total) >= 0.6;
    return { format, confident, known: false, header, ...res };
  }

  // ---------- categorías sugeridas ----------
  /** Texto de una descripción sin números ni símbolos, para comparar movimientos parecidos. */
  const descKey = (s) =>
    norm(s).replace(/[^a-z ]+/g, ' ').split(' ').filter((w) => w.length >= 3).slice(0, 4).join(' ');

  const RULES = [
    { re: /\b(copec|shell|petrobras|aramco|esso|enex)\b/, cat: /bencina|combustible/i },
    { re: /\b(uber|didi|cabify|metro|bip|red movilidad|beat|indriver)\b/, cat: /transporte/i },
    { re: /\b(jumbo|lider|unimarc|tottus|santa isabel|acuenta|mayorista ?10)\b/, cat: /supermercado/i },
  ];

  /** Mapa descKey → categoría, desde los movimientos del usuario (gana el más reciente). */
  function buildHistory(movs) {
    const h = { g: new Map(), i: new Map() };
    const list = (movs || []).filter((m) => (m.t === 'g' || m.t === 'i') && m.n && m.c).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    for (const m of list) {
      const k = descKey(m.n);
      if (k) h[m.t].set(k, m.c);
    }
    return h;
  }

  function suggestCategory(desc, t, history, cats) {
    const list = (cats && cats[t]) || [];
    const k = descKey(desc);
    const hm = history && history[t];
    if (hm && k) {
      if (hm.has(k) && list.includes(hm.get(k))) return hm.get(k);
      const two = k.split(' ').slice(0, 2).join(' ');
      for (const [hk, c] of hm) if (two && hk.split(' ').slice(0, 2).join(' ') === two && list.includes(c)) return c;
    }
    if (t === 'g') {
      const n = norm(desc);
      for (const r of RULES) {
        if (r.re.test(n)) {
          const c = list.find((x) => r.cat.test(x));
          if (c) return c;
        }
      }
      return list.find((x) => /^otros gastos$/i.test(x)) || list.find((x) => /^otros/i.test(x)) || list[0] || 'Otros gastos';
    }
    return list.find((x) => /^otros ingresos$/i.test(x)) || list.find((x) => /^otros/i.test(x)) || list[0] || 'Otros ingresos';
  }

  // ---------- duplicados ----------
  const dayNum = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
  /** ¿Hay un movimiento existente con el mismo monto, en la misma cuenta y a ±2 días? */
  function isDuplicate(item, acc, movs) {
    const a = Math.abs(item.amount), d = dayNum(item.d);
    return (movs || []).some((m) =>
      +m.a === a && typeof m.d === 'string' && (m.acc || '') === (acc || '') && Math.abs(dayNum(m.d) - d) <= 2
      || (+m.a === a && m.t === 'tr' && acc && m.to === acc && typeof m.d === 'string' && Math.abs(dayNum(m.d) - d) <= 2));
  }

  return { norm, decodeText, parseCSV, detectSep, parseAmount, parseDate, findHeader, mapHeader, signature, extract, analyze, descKey, buildHistory, suggestCategory, isDuplicate };
});
