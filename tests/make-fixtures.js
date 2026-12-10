// Genera cartolas FICTICIAS para las pruebas (node tests/make-fixtures.js). No usar cartolas reales.
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');

const OUT = path.join(__dirname, 'fixtures');
fs.mkdirSync(OUT, { recursive: true });

// 1) CSV con cargo y abono separados, filas de encabezado del banco, ; y Latin-1.
const csv = [
  'Banco Ficticio de Chile S.A.;;;;;',
  'Cartola de Cuenta Corriente N° 000-00000-00;;;;;',
  'Cliente: Persona de Prueba;RUT: 11.111.111-1;;;;',
  'Período: 01/11/2026 al 30/11/2026;;;;;',
  ';;;;;',
  'Fecha;N° Documento;Descripción;Cargos ($);Abonos ($);Saldo ($)',
  ';;Saldo inicial;;;"$ 1.000.000"',
  '03/11/2026;1001;COMPRA COPEC LAS CONDES;"$ 35.000";;"$ 965.000"',
  '05/11/2026;1002;Compra Jumbo Kennedy;"$ 82.450";;"$ 882.550"',
  '10/11/2026;1003;Transferencia de Empresa Ficticia SpA;;"$ 1.250.000";"$ 2.132.550"',
  '12/11/2026;1004;UBER TRIP SANTIAGO;"$ 6.890";;"$ 2.125.660"',
  '15-11-2026;1005;Pago Café Ñuñoa;"$ 4.500";;"$ 2.121.160"',
  '28/11/2026;1006;Abono devolución compra;;"$ 12.990";"$ 2.134.150"',
  ';;Total cargos;"$ 128.840";;',
  ';;Total abonos;;"$ 1.262.990";',
  ';;Saldo final;;;"$ 2.134.150"',
  '',
].join('\r\n');
fs.writeFileSync(path.join(OUT, 'banco-cargo-abono.csv'), Buffer.from(csv, 'latin1'));

// 2) XLSX con una columna de monto con signo (texto y números), encabezados del banco.
const wb2 = XLSX.utils.book_new();
const ws2 = XLSX.utils.aoa_to_sheet([
  ['Banco Ejemplo'],
  ['Últimos movimientos Cuenta Vista'],
  [],
  ['Fecha', 'Detalle', 'Monto', 'Saldo'],
  ['01-12-2026', 'PAGO EN LIDER EXPRESS', -15990, 484010],
  ['02-12-2026', 'Shell Vitacura', '-$ 28.000', 456010],
  ['04-12-2026', 'Sueldo diciembre', '$ 1.500.000', 1956010],
  ['05-12-2026', 'Netflix', '(9.990)', 1946020],
  ['07-12-2026', 'Transferencia a Ahorro', -200000, 1746020],
  ['Total', '', 1246020, ''],
]);
XLSX.utils.book_append_sheet(wb2, ws2, 'Movimientos');
XLSX.writeFile(wb2, path.join(OUT, 'banco-monto-signo.xlsx'));

// 3) XLSX con fechas seriales de Excel y columnas cargo/abono.
const serial = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5;
const wb3 = XLSX.utils.book_new();
const ws3 = XLSX.utils.aoa_to_sheet([
  ['Estado de cuenta ficticio'],
  ['Fecha Operación', 'Glosa', 'Cargo', 'Abono'],
  [serial(2026, 10, 30), 'DIDI RIDE', 4320, null],
  [serial(2026, 11, 2), 'UNIMARC PROVIDENCIA', 23110, null],
  [serial(2026, 11, 3), 'Depósito en efectivo', null, 50000],
  [serial(2026, 11, 3), 'Comisión mantención', 3990, null],
]);
for (const ref of ['A3', 'A4', 'A5', 'A6']) ws3[ref].z = 'dd/mm/yyyy';
XLSX.utils.book_append_sheet(wb3, ws3, 'Hoja1');
XLSX.writeFile(wb3, path.join(OUT, 'banco-fechas-seriales.xlsx'));

// 4) CSV con encabezados que la app no reconoce sola (para la pantalla de asignar columnas).
const raro = [
  'Día,Texto,Importe,Ref',
  '2026-12-01,Kiosco esquina,"-1,500",A1',
  '2026-12-02,Pago amigo,"20,000",A2',
  '2026-12-03,Panadería,"-2,300",A3',
  '',
].join('\n');
fs.writeFileSync(path.join(OUT, 'formato-desconocido.csv'), raro, 'utf8');

console.log('Fixtures en', OUT, fs.readdirSync(OUT));
