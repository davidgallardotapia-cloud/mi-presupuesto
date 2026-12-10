const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanSettings, cleanImportFormats, MAX_FORMATS } = require('../server/validate.js');

const fmt = (i, extra = {}) => ({ sig: `fecha|detalle|monto|f${i}`, name: 'Banco', hr: 3, date: 0, desc: 1, amt: 2, cargo: -1, abono: -1, inv: false, ...extra });

test('settings sin importFormats queda igual que antes', () => {
  const { settings } = cleanSettings({ cats: { g: ['A'], i: ['B'] }, accts: [] });
  assert.deepEqual(settings, { cats: { g: ['A'], i: ['B'] }, accts: [] });
  assert.ok(!('importFormats' in settings));
});

test('importFormats válido se conserva', () => {
  const { settings } = cleanSettings({ cats: {}, accts: [], importFormats: [fmt(1)] });
  assert.deepEqual(settings.importFormats, [fmt(1)]);
});

test('importFormats descarta campos desconocidos y acota valores', () => {
  const [f] = cleanImportFormats([{ ...fmt(1), hr: 9999, date: '0', desc: 1.7, amt: 500, cargo: -9, evil: '<script>', __proto__x: 1, name: 'x'.repeat(100), sig: 's'.repeat(400) }]);
  assert.deepEqual(Object.keys(f).sort(), ['abono', 'amt', 'cargo', 'date', 'desc', 'hr', 'inv', 'name', 'sig'].sort());
  assert.equal(f.hr, 199);
  assert.equal(f.date, 0);
  assert.equal(f.desc, 1);
  assert.equal(f.amt, 199);
  assert.equal(f.cargo, -1);
  assert.equal(f.name.length, 40);
  assert.equal(f.sig.length, 300);
});

test('importFormats rechaza formatos que no se pueden leer o mal formados', () => {
  assert.deepEqual(cleanImportFormats([
    null, 'texto', [1, 2], {},
    { ...fmt(1), sig: '' },
    { ...fmt(2), date: -1 },
    { ...fmt(3), desc: undefined },
    { ...fmt(4), amt: -1, cargo: -1, abono: -1 },
  ]), []);
  assert.deepEqual(cleanImportFormats('no es lista'), []);
  // Con solo cargo/abono (sin monto con signo) sí es válido.
  assert.equal(cleanImportFormats([{ ...fmt(5), amt: -1, cargo: 3, abono: 4 }]).length, 1);
});

test(`importFormats: máximo ${MAX_FORMATS} y sin firmas repetidas`, () => {
  const many = Array.from({ length: 50 }, (_, i) => fmt(i));
  assert.equal(cleanImportFormats(many).length, MAX_FORMATS);
  assert.equal(cleanImportFormats([fmt(1), fmt(1, { name: 'otro' })]).length, 1);
});
