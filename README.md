# Mi presupuesto

App web de presupuesto personal en pesos chilenos (CLP). Sirve para registrar gastos, ingresos y transferencias entre cuentas, controlar el margen de la tarjeta de crédito y los topes por categoría, y ver la tendencia de los últimos meses.

Es multiusuario: cada persona crea su cuenta con correo y contraseña, y sus datos quedan en PostgreSQL. Se instala como app en iPhone y Android (PWA) y funciona sin conexión: los cambios se guardan en el dispositivo y se suben solos al volver internet.

- **Backend:** Node 20+, Express 5, PostgreSQL (`pg`).
- **Frontend:** un solo `public/index.html` (la app original) + `manifest.webmanifest` + `sw.js`.
- **Despliegue:** Render, con el Blueprint `render.yaml`.

## Estructura

```
server/
  index.js      servidor Express: seguridad, API y archivos estáticos
  auth.js       registro, login, logout, sesión JWT en cookie, rate limit
  api.js        movimientos, ajustes, topes, importar/exportar, eliminar cuenta
  validate.js   limpieza de los datos que llegan del navegador
  schema.sql    tablas (se aplican solas al arrancar)
  db.js         conexión a PostgreSQL
public/
  index.html    la app
  cartola.js    lector de cartolas bancarias (CSV/Excel), sin servidor
  vendor/       SheetJS (xlsx) para leer Excel, copiado aquí: la CSP no permite CDN
  sw.js         service worker (app disponible sin conexión)
  manifest.webmanifest, icons/
scripts/
  smoke-test.js prueba de la API (npm run smoke)
tests/          pruebas del lector de cartolas y de la validación (npm test)
  fixtures/     cartolas FICTICIAS (npm run fixtures las regenera)
  make-icons.js genera los íconos (npm run icons)
render.yaml     Blueprint de Render
.env.example    variables de entorno
```

## Correr en local

Requisitos: Node 20 o superior y PostgreSQL.

1. Crea una base de datos vacía, por ejemplo `presupuesto`:
   ```sh
   createdb presupuesto
   ```
2. Instala las dependencias:
   ```sh
   npm install
   ```
3. Copia `.env.example` a `.env` y completa los valores:
   - `DATABASE_URL`: tu conexión, por ejemplo `postgres://usuario:clave@localhost:5432/presupuesto`.
   - `JWT_SECRET`: un secreto largo y aleatorio. Para generarlo:
     ```sh
     node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
     ```
4. Arranca el servidor. Las tablas se crean solas.
   ```sh
   npm run dev
   ```
   Abre http://localhost:3000.
5. Pruebas sin servidor (lector de cartolas y validación):
   ```sh
   npm test
   ```
   En otra terminal, con el servidor corriendo, la prueba de la API:
   ```sh
   npm run smoke
   ```
   Cubre registro, login, crear/editar/borrar movimientos, ingresos con `pm`, importar un respaldo, exportar, aislamiento entre dos usuarios, defensas CSRF, eliminar cuenta y rate limit. La prueba de rate limit agota el límite de intentos de login de tu IP por 15 minutos, así que reinicia el servidor si vas a seguir probando.

`.env` está en `.gitignore`: nunca subas secretos al repositorio.

## Desplegar en Render

La app **no tiene una base de datos propia**: comparte la instancia PostgreSQL pagada `barbershop-db` (la de Agendasmart) y guarda todo en su propio esquema, `presupuesto`.

1. En Render: **New → Blueprint** y elige este repositorio.
2. Render lee `render.yaml` y crea el Web Service `mi-presupuesto`, que sirve la API y el frontend en el mismo dominio (sin CORS). Queda en **Oregon**, la misma región de `barbershop-db`, para conectarse por la red interna, y recibe estas variables:
   - `DATABASE_URL`, tomada de `barbershop-db`;
   - `DB_SCHEMA=presupuesto`;
   - `JWT_SECRET`, generada al azar por Render. No tienes que escribir ningún secreto.
3. Revisa el plan que muestra Render y confirma con **Apply**.
4. Cuando termine el deploy, abre la URL `https://mi-presupuesto-xxxx.onrender.com`. Cada push a la rama principal vuelve a desplegar (`autoDeploy: true`).

Para usar el dominio de Agendasmart (por ejemplo `presupuesto.agendasmart.cl`):

1. En Render: Web Service → Settings → Custom Domains → Add.
2. En el DNS del dominio, crea un `CNAME` con nombre `presupuesto` que apunte a la URL `.onrender.com` del servicio.
3. Vuelve a Render y verifica. Render emite el certificado HTTPS.

### Base compartida con Agendasmart

- Al arrancar, el servidor crea el esquema `presupuesto` si no existe y fija `search_path` solo a ese esquema.
- Si la conexión no queda dentro de él, o si alguna tabla de la app (`users`, `movements`, `settings`, `limits`) resuelve a otro esquema, **el servidor no arranca**. Así nunca lee ni escribe tablas de Agendasmart con el mismo nombre, como `public.users`.
- Ambas apps usan el mismo usuario de base de datos: la separación es por esquema, no por permisos.
- Ambas comparten el disco y la capacidad del plan de `barbershop-db`.
- Para respaldar o borrar solo los datos de Mi presupuesto: `pg_dump --schema=presupuesto` o `DROP SCHEMA presupuesto CASCADE`. Hazlo con cuidado, es la base de producción de Agendasmart.
- En local, `DB_SCHEMA` puede quedar vacío y las tablas se crean en `public` de tu base de pruebas.

### Costos

- Base de datos: sin costo extra, porque usa `barbershop-db`, que ya pagas.
- Web Service: plan **free**, que se duerme tras unos minutos sin uso; la primera visita después tarda en responder. Para tenerlo siempre activo, cambia `plan: free` por `plan: starter` en `render.yaml`. Los precios están en https://render.com/pricing.

## Importar cartola del banco

Botón **Importar cartola** en Ajustes › Respaldo y en la pestaña de cada cuenta (esa cuenta queda preseleccionada).

- Acepta Excel (`.xlsx`, `.xls`) y CSV (separador `;` o `,`, en UTF-8 o Latin-1). Todo se lee **en el navegador**: el archivo no se sube al servidor, solo los movimientos que el usuario confirma. Sin IA y sin costo por uso.
- SheetJS (`public/vendor/xlsx.full.min.js`, licencia Apache 2.0 en `xlsx.LICENSE.txt`) se carga solo al abrir el importador. Para actualizarlo: `npm install -D https://cdn.sheetjs.com/xlsx-<versión>/xlsx-<versión>.tgz` y copia `node_modules/xlsx/dist/xlsx.full.min.js` a `public/vendor/`.
- Detección automática (`public/cartola.js`): salta las filas del banco hasta el primer encabezado (fecha, descripción/detalle/glosa, cargo, abono, monto, saldo, documento…). Lee fechas `dd/mm/aaaa`, `dd-mm-aaaa`, `aaaa-mm-dd` y seriales de Excel; montos en formato chileno (`$ 1.234.567`, negativos con `-` o entre paréntesis), en una columna con signo o en dos (cargo/abono). Ignora saldo, totales y filas vacías.
- Si no está segura, pide asignar las columnas con una vista previa de 5 filas y guarda ese **formato** en `settings.importFormats` (máximo 20, validado en `server/validate.js`), reconocido por la firma de los encabezados la próxima vez.
- Revisión antes de guardar: cuenta de destino para todo el lote, cada fila con su categoría sugerida (mismo texto que movimientos anteriores, luego palabras clave como copec/shell → Bencina, uber/metro → Transporte, jumbo/lider → Supermercado; si no existe, "Otros gastos"). Cargos son gastos y abonos ingresos; cada fila puede pasar a transferencia entre cuentas propias. Los posibles duplicados (mismo monto, misma cuenta, ±2 días) quedan desmarcados.
- Se guarda con la cola sin conexión (`POST /api/import` en lotes de 500) y el aviso final trae **Deshacer**.
- **No subas cartolas reales al repositorio**: las pruebas usan solo `tests/fixtures`, generadas con datos inventados.

## API

Todas las rutas, salvo las de `/api/auth`, exigen sesión, y todas las consultas filtran por el `user_id` de la sesión. Si una petición que modifica datos trae `Origin`, este debe ser el mismo sitio, y el cuerpo debe ser JSON.

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/api/auth/register` | `{email, password}` crea la cuenta e inicia sesión |
| POST | `/api/auth/login` | `{email, password}` inicia sesión (máx. 10 intentos cada 15 min por IP) |
| POST | `/api/auth/logout` | cierra sesión |
| GET | `/api/me` | `{email}` del usuario con sesión |
| GET / PUT | `/api/settings` | ajustes `{cats:{g,i}, accts:[...]}` |
| GET / PUT | `/api/limits` | topes `{categoria: monto}` |
| GET | `/api/movs` | todos los movimientos |
| GET | `/api/movs?month=YYYY-MM` | movimientos que cuentan en ese mes (usa `pm` si existe) |
| POST | `/api/movs` | crea un movimiento (409 si el id ya existe) |
| PUT | `/api/movs/:id` | crea o reemplaza: es idempotente, y lo usa la cola sin conexión |
| DELETE | `/api/movs/:id` | borra un movimiento |
| POST | `/api/import` | recibe el JSON de "Descargar respaldo" y agrega solo lo que falta |
| GET | `/api/export` | descarga el respaldo en el mismo formato |
| DELETE | `/api/account` | `{password}` borra la cuenta y todos sus datos |

### Formato de datos

Son los mismos campos de la app original, así que los respaldos antiguos se importan tal cual.

- **Movimiento:** `id`, `t` (`g` gasto, `i` ingreso, `tr` transferencia), `a` (monto entero en CLP), `c` (categoría), `d` (`YYYY-MM-DD`), `n` (detalle), `acc` (cuenta), `to` (cuenta destino de una transferencia), `r` (fijo mensual), `rq`/`rt` (cuota actual/total), `re` (último mes `YYYY-MM`), `sid` (serie del fijo), `pm` (mes en que cuenta un ingreso, `YYYY-MM`), `ts`.
- **Ajustes:** `cats {g:[], i:[]}`, `accts [{id, name, ini, kind, main, sh, pc, tab, def, lim, cov, cie, pag}]`.
- **Topes:** `{categoria: monto}`.
- **Respaldo:** `{app: "mi-presupuesto", version: 1, exportado, movs, ajustes, topes}`.

Tablas: `users`, `movements` (una fila por movimiento, clave `(user_id, id)`), `settings` y `limits` (un JSONB por usuario).

## Cómo funciona el guardado en el navegador

- Al abrir, la app muestra la copia local (`localStorage`) y luego la actualiza con los datos del servidor.
- Cada cambio se aplica al instante en pantalla y entra en una cola (`pp_q`) que se envía a la API. Si no hay conexión, la cola espera. Se reintenta cada 15 segundos, al volver la conexión y al volver a la app.
- Los cambios en la cola se aplican sobre lo que llega del servidor, así que no se pierden.
- Al cerrar sesión se borra la copia local. Si quedan cambios sin subir, la app avisa antes.
- La primera vez que alguien inicia sesión en un navegador donde usaba la versión anterior (solo local), sus movimientos, ajustes y topes se suben a la cuenta. Solo se agrega lo que falta.

## Reglas de negocio (no cambiaron)

- **Margen de la tarjeta:** es el mínimo entre (tope mensual − compras no fijas del mes en esa tarjeta) y (cov% del saldo de la cuenta principal − esas mismas compras). Los gastos fijos no descuentan margen.
- Las cuentas **compartidas** y **por cobrar** no suman en los totales.
- Los ingresos con `pm` cuentan en ese mes.

## Seguridad

- Las contraseñas se guardan con bcrypt (`bcryptjs`, costo 12) y el login tarda lo mismo exista o no el correo.
- La sesión es un JWT HS256 de 30 días, en la cookie `pp_sess` (`HttpOnly`, `SameSite=Lax` y `Secure` en producción). Al eliminar la cuenta, las sesiones antiguas dejan de servir.
- Hay rate limit en login, registro y eliminación de cuenta.
- Helmet agrega CSP y otras cabeceras de seguridad.
- Cada consulta filtra por `user_id`. Si otro usuario usa el mismo id de movimiento, se crea una fila distinta: la clave es `(user_id, id)`.

## Pendiente para comercializar

- Términos y condiciones y política de privacidad (Ley 19.628 y su actualización, Ley 21.719).
- Recuperar la contraseña por correo (requiere un proveedor de email).
- Cobro o suscripción, si corresponde.
- Respaldos automáticos de la base (incluidos en los planes pagados de Render).
