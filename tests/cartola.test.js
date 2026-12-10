const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const C = require('../public/cartola.js');

const FX = path.join(__dirname, 'fixtures');
const csvRows = (f) => C.parseCSV(C.decodeText(fs.readFileSync(path.join(FX, f))));
// Igual que en el navegador: primera hoja, valores crudos (números y fechas seriales).
const xlsxRows = (f) => {
  const wb = XLSX.read(fs.readFileSync(path.join(FX, f)));
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
};

test('montos en formato chileno', () => {
  assert.equal(C.parseAmount('$ 1.234.567'), 1234567);
  assert.equal(C.parseAmount('-12.990'), -12990);
  assert.equal(C.parseAmount('(5.000)'), -5000);
  assert.equal(C.parseAmount('5.000-'), -5000);
  assert.equal(C.parseAmount('-$ 28.000'), -28000);
  assert.equal(C.parseAmount('1.234,50'), 1235);
  assert.equal(C.parseAmount('1,500'), 1500);
  assert.equal(C.parseAmount(-15990), -15990);
  assert.equal(C.parseAmount(''), null);
  assert.equal(C.parseAmount('abc'), null);
});

test('fechas dd/mm/aaaa, dd-mm-aaaa, aaaa-mm-dd y seriales de Excel', () => {
  assert.equal(C.parseDate('03/11/2026'), '2026-11-03');
  assert.equal(C.parseDate('15-11-2026'), '2026-11-15');
  assert.equal(C.parseDate('2026-12-01'), '2026-12-01');
  assert.equal(C.parseDate('5/1/26'), '2026-01-05');
  assert.equal(C.parseDate('01/12/2026 10:22'), '2026-12-01');
  assert.equal(C.parseDate(46325), '2026-10-30');
  assert.equal(C.parseDate(46325.75), '2026-10-30', 'serial con hora');
  assert.equal(C.parseDate('31/02/2026'), null);
  assert.equal(C.parseDate('Saldo final'), null);
  assert.equal(C.parseDate(1500), null);
});

test('CSV: separador ; y Latin-1', () => {
  const text = C.decodeText(fs.readFileSync(path.join(FX, 'banco-cargo-abono.csv')));
  assert.equal(C.detectSep(text), ';');
  assert.match(text, /Ñuñoa/);
  assert.equal(C.decodeText(Buffer.from('﻿a,b\n1,2', 'utf8')), 'a,b\n1,2');
});

test('CSV con cargo/abono separados y filas del banco antes de la tabla', () => {
  const r = C.analyze(csvRows('banco-cargo-abono.csv'), []);
  assert.equal(r.confident, true);
  assert.equal(r.format.hr, 5);
  assert.deepEqual([r.format.date, r.format.desc, r.format.cargo, r.format.abono, r.format.amt], [0, 2, 3, 4, -1]);
  assert.deepEqual(r.items.map((i) => [i.d, i.amount]), [
    ['2026-11-03', -35000], ['2026-11-05', -82450], ['2026-11-10', 1250000],
    ['2026-11-12', -6890], ['2026-11-15', -4500], ['2026-11-28', 12990],
  ]);
  assert.equal(r.items[4].n, 'Pago Café Ñuñoa');
  assert.equal(r.skipped, 4, 'saldo inicial, totales y saldo final');
});

test('XLSX con monto con signo', () => {
  const r = C.analyze(xlsxRows('banco-monto-signo.xlsx'), []);
  assert.equal(r.confident, true);
  assert.equal(r.format.amt, 2);
  assert.deepEqual(r.items.map((i) => i.amount), [-15990, -28000, 1500000, -9990, -200000]);
  assert.equal(r.items[0].d, '2026-12-01');
});

test('XLSX con fechas seriales de Excel', () => {
  const r = C.analyze(xlsxRows('banco-fechas-seriales.xlsx'), []);
  assert.equal(r.confident, true);
  assert.deepEqual(r.items.map((i) => [i.d, i.amount, i.n]), [
    ['2026-10-30', -4320, 'DIDI RIDE'], ['2026-11-02', -23110, 'UNIMARC PROVIDENCIA'],
    ['2026-11-03', 50000, 'Depósito en efectivo'], ['2026-11-03', -3990, 'Comisión mantención'],
  ]);
});

test('formato desconocido: no está seguro y luego reconoce el formato guardado', () => {
  const rows = csvRows('formato-desconocido.csv');
  const r = C.analyze(rows, []);
  assert.equal(r.confident, false);
  assert.equal(r.format.desc, -1);
  // El usuario asigna columnas y se guarda como formato.
  const saved = { ...r.format, desc: 1, amt: 2 };
  const again = C.analyze(rows, [saved]);
  assert.equal(again.known, true);
  assert.equal(again.confident, true);
  assert.deepEqual(again.items.map((i) => [i.d, i.amount, i.n]), [
    ['2026-12-01', -1500, 'Kiosco esquina'], ['2026-12-02', 20000, 'Pago amigo'], ['2026-12-03', -2300, 'Panadería'],
  ]);
  // Invertir el signo (bancos que muestran los cargos en positivo).
  assert.equal(C.extract(rows, { ...saved, inv: true }).items[0].amount, 1500);
});

test('categoría sugerida: historial, reglas por palabra y Otros gastos', () => {
  const cats = { g: ['Supermercado', 'Bencina', 'Transporte', 'Cafés', 'Otros gastos'], i: ['Sueldo', 'Otros ingresos'] };
  const hist = C.buildHistory([
    { t: 'g', n: 'Pago Café Ñuñoa 123', c: 'Cafés', ts: 1 },
    { t: 'i', n: 'Transferencia de Empresa Ficticia SpA', c: 'Sueldo', ts: 2 },
  ]);
  assert.equal(C.suggestCategory('PAGO CAFE NUNOA 999', 'g', hist, cats), 'Cafés');
  assert.equal(C.suggestCategory('Transferencia de Empresa Ficticia SpA', 'i', hist, cats), 'Sueldo');
  assert.equal(C.suggestCategory('COMPRA COPEC LAS CONDES', 'g', hist, cats), 'Bencina');
  assert.equal(C.suggestCategory('UBER TRIP', 'g', hist, cats), 'Transporte');
  assert.equal(C.suggestCategory('Compra Jumbo Kennedy', 'g', hist, cats), 'Supermercado');
  assert.equal(C.suggestCategory('Ferretería', 'g', hist, cats), 'Otros gastos');
  assert.equal(C.suggestCategory('Depósito', 'i', hist, cats), 'Otros ingresos');
  // Si la categoría de la regla no existe, no la inventa.
  assert.equal(C.suggestCategory('COPEC', 'g', hist, { g: ['Comida', 'Otros gastos'] }), 'Otros gastos');
  assert.equal(C.suggestCategory('Shell', 'g', null, { g: ['Combustible', 'Otros gastos'] }), 'Combustible');
});

test('posibles duplicados: mismo monto, misma cuenta, ±2 días', () => {
  const movs = [
    { t: 'g', a: 35000, d: '2026-11-01', acc: 'cc' },
    { t: 'tr', a: 200000, d: '2026-12-07', acc: 'cc', to: 'ah' },
  ];
  assert.equal(C.isDuplicate({ d: '2026-11-03', amount: -35000 }, 'cc', movs), true);
  assert.equal(C.isDuplicate({ d: '2026-11-04', amount: -35000 }, 'cc', movs), false);
  assert.equal(C.isDuplicate({ d: '2026-11-03', amount: -35000 }, 'otra', movs), false);
  assert.equal(C.isDuplicate({ d: '2026-11-02', amount: -35001 }, 'cc', movs), false);
  assert.equal(C.isDuplicate({ d: '2026-12-08', amount: 200000 }, 'ah', movs), true, 'transferencia recibida');
});
