// Prueba de humo de la API contra un servidor corriendo (npm start en otra terminal).
//   BASE=http://localhost:3000 npm test
// Crea usuarios de prueba con correos aleatorios y borra sus cuentas al final.
// La última prueba agota el rate limit de login de tu IP: reinicia el servidor después si quieres seguir probando.
const assert = require('node:assert/strict');

const BASE = process.env.BASE || 'http://localhost:3000';
const rnd = Math.random().toString(36).slice(2, 8);
let passed = 0;

function client() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, path, body, headers = {}) {
      const h = { ...headers };
      if (cookie) h.cookie = cookie;
      if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
      const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
      const set = res.headers.getSetCookie();
      for (const c of set) {
        const [kv] = c.split(';');
        cookie = kv.endsWith('=') ? '' : kv;
      }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch {}
      return { status: res.status, json, setCookie: set };
    },
  };
}

async function step(name, fn) {
  await fn();
  passed++;
  console.log('  ok  ' + name);
}

const mov = (id, extra = {}) => ({ id, t: 'g', a: 12500, c: 'Supermercado', d: '2026-11-15', n: 'Jumbo', acc: 'a1', to: '', r: false, rq: 0, rt: 0, re: '', sid: id, pm: '', ts: 1763200000000, fd: '', ...extra });

(async () => {
  const A = client(), B = client(), anon = client();
  const emailA = `prueba-a-${rnd}@example.com`, emailB = `prueba-b-${rnd}@example.com`;
  const pwA = 'clave-segura-A1', pwB = 'clave-segura-B2';
  console.log('Probando', BASE);

  await step('healthz responde', async () => {
    const r = await anon.req('GET', '/healthz');
    assert.equal(r.status, 200);
  });
  await step('sin sesión /api/me da 401', async () => {
    assert.equal((await anon.req('GET', '/api/me')).status, 401);
    assert.equal((await anon.req('GET', '/api/movs')).status, 401);
  });

  // ---- registro y login ----
  await step('registro crea cuenta y deja cookie httpOnly SameSite=Lax', async () => {
    const r = await A.req('POST', '/api/auth/register', { email: emailA.toUpperCase(), password: pwA });
    assert.equal(r.status, 201);
    assert.equal(r.json.email, emailA);
    const c = r.setCookie.join(';');
    assert.match(c, /pp_sess=/);
    assert.match(c, /HttpOnly/i);
    assert.match(c, /SameSite=Lax/i);
  });
  await step('registro repetido da 409; contraseña corta da 400', async () => {
    assert.equal((await anon.req('POST', '/api/auth/register', { email: emailA, password: 'otra-clave-123' })).status, 409);
    assert.equal((await anon.req('POST', '/api/auth/register', { email: `x-${rnd}@example.com`, password: 'corta' })).status, 400);
  });
  await step('logout borra la sesión; login malo 401; login bueno 200', async () => {
    assert.equal((await A.req('POST', '/api/auth/logout', {})).status, 204);
    assert.equal(A.cookie, '');
    assert.equal((await A.req('GET', '/api/me')).status, 401);
    assert.equal((await A.req('POST', '/api/auth/login', { email: emailA, password: 'mala-clave' })).status, 401);
    const r = await A.req('POST', '/api/auth/login', { email: emailA, password: pwA });
    assert.equal(r.status, 200);
    assert.equal((await A.req('GET', '/api/me')).json.email, emailA);
  });

  // ---- movimientos ----
  await step('crear movimiento (POST) y no duplicarlo', async () => {
    const r = await A.req('POST', '/api/movs', mov('m1'));
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, mov('m1'));
    assert.equal((await A.req('POST', '/api/movs', mov('m1'))).status, 409);
  });
  await step('gasto pagado por cuenta compartida guarda fd; ingresos y misma cuenta no', async () => {
    const r = await A.req('POST', '/api/movs', mov('mfd', { fd: 'mp1' }));
    assert.equal(r.status, 201);
    assert.equal(r.json.fd, 'mp1');
    assert.equal((await A.req('POST', '/api/movs', mov('mfd2', { t: 'i', fd: 'mp1' }))).json.fd, '');
    assert.equal((await A.req('POST', '/api/movs', mov('mfd3', { fd: 'a1' }))).json.fd, '');
    for (const id of ['mfd', 'mfd2', 'mfd3']) await A.req('DELETE', '/api/movs/' + id);
  });
  await step('editar movimiento (PUT) conserva todos los campos', async () => {
    const edited = mov('m1', { a: 15990, n: 'Líder', r: true, rq: 2, rt: 6 });
    const r = await A.req('PUT', '/api/movs/m1', edited);
    assert.equal(r.status, 200);
    const all = (await A.req('GET', '/api/movs')).json;
    assert.deepEqual(all.find((m) => m.id === 'm1'), edited);
  });
  await step('ingreso con pm cuenta en ese mes (GET ?month=)', async () => {
    const sueldo = mov('m2', { t: 'i', a: 1500000, c: 'Sueldo', d: '2026-11-28', n: 'Sueldo', pm: '2026-12' });
    assert.equal((await A.req('PUT', '/api/movs/m2', sueldo)).status, 201);
    const dic = (await A.req('GET', '/api/movs?month=2026-12')).json.map((m) => m.id);
    const nov = (await A.req('GET', '/api/movs?month=2026-11')).json.map((m) => m.id);
    assert.deepEqual(dic, ['m2']);
    assert.deepEqual(nov, ['m1']);
    assert.equal((await A.req('GET', '/api/movs?month=2026-13')).status, 400);
  });
  await step('transferencia guarda cuenta destino', async () => {
    const tr = mov('m3', { t: 'tr', a: 200000, c: 'Transferencia', acc: 'a1', to: 'a2', n: 'Pago tarjeta' });
    assert.equal((await A.req('PUT', '/api/movs/m3', tr)).status, 201);
    assert.equal((await A.req('GET', '/api/movs')).json.find((m) => m.id === 'm3').to, 'a2');
  });
  await step('borrar movimiento (DELETE)', async () => {
    assert.equal((await A.req('DELETE', '/api/movs/m3')).status, 204);
    assert.ok(!(await A.req('GET', '/api/movs')).json.some((m) => m.id === 'm3'));
    assert.equal((await A.req('DELETE', '/api/movs/m3')).status, 204); // idempotente
  });
  await step('rechaza movimientos inválidos', async () => {
    assert.equal((await A.req('PUT', '/api/movs/m9', mov('m9', { t: 'x' }))).status, 400);
    assert.equal((await A.req('PUT', '/api/movs/m9', mov('m9', { a: 10.5 }))).status, 400);
    assert.equal((await A.req('PUT', '/api/movs/m9', mov('m9', { d: '2026-02-30' }))).status, 400);
    assert.equal((await A.req('PUT', '/api/movs/m9', mov('otro'))).status, 400);
  });

  // ---- ajustes y topes ----
  const ajustes = { cats: { g: ['Supermercado', 'Bencina'], i: ['Sueldo'] }, accts: [
    { id: 'a1', name: 'Cuenta corriente', ini: 500000, kind: 'main', main: true, sh: false, pc: false, tab: false, def: false },
    { id: 'a2', name: 'Tarjeta', ini: -120000, kind: 'cc', main: false, sh: false, pc: false, tab: true, def: true, lim: 400000, cov: 30, cie: 20, pag: 5 },
  ] };
  await step('ajustes y topes se guardan y se leen', async () => {
    assert.equal((await A.req('GET', '/api/settings')).json, null);
    assert.equal((await A.req('PUT', '/api/settings', ajustes)).status, 200);
    assert.deepEqual((await A.req('GET', '/api/settings')).json, ajustes);
    assert.equal((await A.req('PUT', '/api/limits', { Supermercado: 250000, Bencina: 80000 })).status, 200);
    assert.deepEqual((await A.req('GET', '/api/limits')).json, { Supermercado: 250000, Bencina: 80000 });
  });

  // ---- respaldo ----
  const backup = {
    app: 'mi-presupuesto', version: 1, exportado: '2026-12-01T12:00:00.000Z',
    movs: [mov('m1', { a: 1 }), mov('b1', { d: '2026-10-03' }), mov('b2', { t: 'i', a: 900000, c: 'Freelance / boletas', d: '2026-10-10' }), { id: 'roto' }],
    ajustes: { cats: { g: ['Supermercado', 'Mascotas'], i: ['Sueldo', 'Ventas'] }, accts: [ajustes.accts[0], { id: 'a3', name: 'Cuenta RUT', ini: 30000 }] },
    topes: { Supermercado: 1, Mascotas: 40000 },
  };
  await step('importar respaldo agrega solo lo que falta', async () => {
    const r = await A.req('POST', '/api/import', backup);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { added: 2, already: 1, skipped: 1, acctsAdded: 1 });
    const all = (await A.req('GET', '/api/movs')).json;
    assert.equal(all.find((m) => m.id === 'm1').a, 15990, 'no pisa un movimiento existente');
    assert.deepEqual(all.map((m) => m.id).sort(), ['b1', 'b2', 'm1', 'm2']);
    const s = (await A.req('GET', '/api/settings')).json;
    assert.deepEqual(s.cats, { g: ['Supermercado', 'Bencina', 'Mascotas'], i: ['Sueldo', 'Ventas'] });
    assert.deepEqual(s.accts.map((a) => a.id), ['a1', 'a2', 'a3']);
    assert.deepEqual((await A.req('GET', '/api/limits')).json, { Supermercado: 250000, Bencina: 80000, Mascotas: 40000 });
    const again = await A.req('POST', '/api/import', backup);
    assert.equal(again.json.added, 0);
  });
  await step('exportar devuelve el mismo formato del respaldo', async () => {
    const r = await A.req('GET', '/api/export');
    assert.equal(r.status, 200);
    assert.equal(r.json.app, 'mi-presupuesto');
    assert.equal(r.json.version, 1);
    assert.equal(r.json.movs.length, 4);
    assert.equal(r.json.ajustes.accts.length, 3);
    assert.equal(r.json.topes.Mascotas, 40000);
  });

  // ---- aislamiento entre usuarios ----
  await step('el usuario B no ve ni toca los datos de A', async () => {
    assert.equal((await B.req('POST', '/api/auth/register', { email: emailB, password: pwB })).status, 201);
    assert.deepEqual((await B.req('GET', '/api/movs')).json, []);
    assert.equal((await B.req('GET', '/api/settings')).json, null);
    assert.deepEqual((await B.req('GET', '/api/limits')).json, {});
    // Mismo id que un movimiento de A: crea uno propio de B, no edita el de A.
    assert.equal((await B.req('PUT', '/api/movs/m1', mov('m1', { a: 999 }))).status, 201);
    assert.equal((await B.req('DELETE', '/api/movs/m2')).status, 204);
    const a = (await A.req('GET', '/api/movs')).json;
    assert.equal(a.find((m) => m.id === 'm1').a, 15990);
    assert.ok(a.some((m) => m.id === 'm2'));
    const b = (await B.req('GET', '/api/movs')).json;
    assert.deepEqual(b.map((m) => [m.id, m.a]), [['m1', 999]]);
    assert.equal((await B.req('GET', '/api/export')).json.movs.length, 1);
  });

  // ---- defensas ----
  await step('rechaza otro origen y cuerpos que no son JSON', async () => {
    assert.equal((await A.req('PUT', '/api/limits', { x: 1 }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await A.req('PUT', '/api/limits', 'x=1', { 'content-type': 'text/plain' })).status, 415);
  });
  await step('una cookie alterada no sirve', async () => {
    const fake = client();
    const r = await fetch(BASE + '/api/me', { headers: { cookie: A.cookie.slice(0, -3) + 'abc' } });
    assert.equal(r.status, 401);
    assert.equal((await fake.req('GET', '/api/me')).status, 401);
  });

  // ---- eliminar cuenta ----
  await step('eliminar cuenta pide contraseña y borra todo', async () => {
    const oldCookie = A.cookie;
    assert.equal((await A.req('DELETE', '/api/account', { password: 'mala' })).status, 403);
    assert.equal((await A.req('DELETE', '/api/account', { password: pwA })).status, 204);
    const r = await fetch(BASE + '/api/me', { headers: { cookie: oldCookie } });
    assert.equal(r.status, 401, 'la sesión vieja ya no sirve');
    assert.equal((await A.req('POST', '/api/auth/login', { email: emailA, password: pwA })).status, 401);
    // B sigue intacto
    assert.equal((await B.req('GET', '/api/movs')).json.length, 1);
    assert.equal((await B.req('DELETE', '/api/account', { password: pwB })).status, 204);
  });

  await step('rate limit en login (429 tras varios intentos)', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await anon.req('POST', '/api/auth/login', { email: `nadie-${rnd}@example.com`, password: 'x' })).status;
    assert.equal(last, 429);
  });

  console.log(`\n${passed} pruebas OK`);
})().catch((e) => {
  console.error('\nFALLÓ:', e.message);
  process.exit(1);
});
