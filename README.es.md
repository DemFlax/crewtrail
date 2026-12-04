# Crewtrail

Plataforma de operaciones para empresas de tours. Un manager dirige el día a
día de un negocio de tours — el calendario, qué guía lleva cada tour, quién
está disponible, los intercambios entre guías cuando cambian los planes, lo
que ha costado un tour en proveedores y lo que factura cada guía a fin de
mes — desde una sola herramienta en vez de una mezcla de hojas de cálculo y
mensajes. Los guías tienen su propia vista de lo que tienen asignado, su
disponibilidad y sus facturas.

Este repositorio es una versión pública y sin datos identificables: no
lleva el nombre de la empresa real, datos de reservas reales ni credenciales
de producción. Viene con un conjunto de datos de ejemplo y una forma propia
de simular reservas nuevas, para poder probar todo el flujo de principio a
fin sin una fuente de reservas real.

## Cómo está construida

- Frontend: HTML y JavaScript sencillos (sin framework), empaquetados con
  [Vite](https://vitejs.dev/) y con estilos de [Tailwind CSS](https://tailwindcss.com/).
- Backend: [Firebase](https://firebase.google.com/) — Hosting,
  Authentication, Firestore y Cloud Functions en Node.js 22.
- Calendario y almacenamiento de la demo: un proyecto de Google Apps Script
  con los servicios avanzados de Calendar, Drive y Sheets activados,
  desplegado como Web App, al que llaman las Cloud Functions como un proxy
  de servidor a servidor.

Ver [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (en inglés) para el
esquema de Firestore, los flujos principales y el contrato entre las Cloud
Functions y el Apps Script.

## Qué hace

- *Manager*: ver el calendario, asignar un guía a un tour, gestionar los
  registros de guías y proveedores, revisar los costes de proveedores y las
  facturas mensuales de los guías.
- *Guía*: ver los tours asignados, fijar la disponibilidad de la mañana,
  ofrecer o reclamar un intercambio de turno, registrar los costes de
  proveedores de un tour y seguir sus propias facturas.
- *Simulate booking*: una acción solo del manager que crea una reserva de
  demo al azar (tour, fecha, franja horaria y número de clientes) en el
  calendario de la demo, para poder probar las partes de la app que
  dependen de una reserva sin una fuente de reservas real.
- *Demo inbox*: cada mensaje que la app enviaría por correo (los mensajes
  al cliente antes y después del tour, los avisos de facturas, las
  recuperaciones de contraseña, las alertas de disponibilidad y de segundo
  turno) se escribe en una colección de Firestore en su lugar, y el manager
  la lee desde una página de bandeja dentro de la propia app.
- *Reinicio nocturno*: una vez al día los datos de la demo se
  reconstruyen desde un archivo de semilla — guías, proveedores, tours,
  eventos del calendario, turnos y un lote de reservas pasadas y futuras —
  para que la demo siempre empiece desde un estado limpio y conocido.

## Arquitectura

```
 Navegador (manager / guía)
        |
        |--servido por-->  Firebase Hosting (paquete estático de HTML/JS)
        |
        |--inicio de sesión / claims de rol-->  Firebase Auth
        |
        |--lee/escribe directamente (según firestore.rules)-->  Firestore
        |
        |--llama a-->  Cloud Functions (Node.js 22)
                       - funciones callable/HTTP que usa el frontend
                       - funciones programadas (reinicio nocturno, facturas, alertas...)
                            |                              |
                            v                              v
                       Firestore                Apps Script Web App
                       (guides, shifts, vendors,  (calendario/Drive/Sheets de la demo)
                        vendor_costs,              - Calendar: los tours como eventos
                        guide_invoices,             - Drive: tickets de proveedores, facturas
                        trade_offers, demo_inbox...)- Sheets: filas de costes de proveedores
```

## Demo

- https://crewtrail-demo.web.app

Entra desde la página de acceso con cualquiera de los dos roles de demo; no
hace falta contraseña para esas dos cuentas.

## Ejecutarla en local

1. Instalar las dependencias: `npm install` en la raíz del repositorio y en
   `functions/`.
2. Copiar `.firebaserc.example` como `.firebaserc` y copiar
   `public/firebase-config.local.example.json` como
   `public/firebase-config.local.json`; poner el mismo ID de proyecto en
   los dos archivos (los emuladores separan los datos por proyecto, así
   que el navegador y las Cloud Functions tienen que usar el mismo
   proyecto; no hace falta un proyecto Firebase real para los emuladores).
   El `apiKey`, `appId` y `messagingSenderId` de `firebase-config.local.json`
   pueden quedarse con los valores de ejemplo.
3. Arrancar los emuladores con ese mismo ID de proyecto:
   ```
   firebase emulators:start --project your-project-id
   ```
   Esto sirve las Cloud Functions en el puerto 5001, Firestore en el 8082,
   Firebase Auth en el 9099, Hosting en el 5000, y la interfaz de los
   emuladores. El emulador de Hosting sirve la carpeta `dist/` tal cual
   (`hosting.public` de `firebase.json`), así que solo tiene algo que
   servir después de `npm run build`.
4. En otra terminal, ejecutar `npm run dev` para arrancar el servidor de
   Vite. Este es el que habla con los emuladores en marcha:
   `public/js/firebase-config.js` se conecta a los emuladores de Auth,
   Firestore y Functions solo cuando la página la sirve el servidor de
   Vite en `localhost`/`127.0.0.1` (`import.meta.env.DEV`). Una llamada se
   salta el emulador de Functions incluso en este modo:
   `public/js/completar-registro.js` llama a `assignGuideClaims` con un
   `fetch` directo a
   `https://us-central1-<projectId>.cloudfunctions.net/...`, así que esa
   llamada siempre necesita una función `assignGuideClaims` desplegada de
   verdad (o un sustituto) para completar el registro de un guía en local.
5. Los emuladores arrancan vacíos y no hay forma puramente local de
   llenarlos: la única función que escribe los datos de semilla,
   `resetDemo`, siempre llama primero a la acción `resetDemoCalendar` del
   Apps Script Web App desplegado y aborta sin tocar Firestore si esa
   llamada falla (`functions/src/demo-reset.js:428-441`) — sin
   `APPS_SCRIPT_URL` y `APPS_SCRIPT_API_KEY` apuntando a un Web App
   desplegado de verdad, `callAppsScript` lanza
   `APPS_SCRIPT_URL not configured` (`functions/src/shared.js:26`).
   `firebase.json` tampoco
   configura el emulador de Pub/Sub que necesita el emulador de Functions
   para cargar una función `onSchedule`, y la interfaz de los emuladores no
   tiene ninguna acción para lanzar una a mano. Los datos de semilla los
   carga la ejecución nocturna de `resetDemo` en el proyecto desplegado, o
   lanzando esa misma función desplegada a mano justo después del primer
   despliegue (ver "Resumen del despliegue" más abajo), lo que necesita el
   Apps Script Web App de la demo y sus dos secretos.
6. Ejecutar las pruebas: `npm test` ejecuta las de Cloud Functions y las
   de la web; `npm run test:emulators` ejecuta las reglas de Firestore y las
   de integración contra el emulador de Firestore (necesita `firebase-tools`
   y Java 11+).

Una construcción de producción (`npm run build`, servida por el emulador de
Hosting o por Hosting real) no lee `firebase-config.local.json`
directamente: en tiempo de ejecución, `loadFirebaseConfig`
(`public/js/firebase-config.js:6-16`) primero intenta `/__/firebase/init.json`,
que Firebase Hosting y su emulador sirven automáticamente para el proyecto
con el que están corriendo, y solo recurre a `/firebase-config.local.json`
si esa petición falla.

## Resumen del despliegue

1. Crear un proyecto Firebase en el plan Blaze y activar Authentication,
   Firestore y Hosting.
2. Dar a la cuenta de servicio de Cloud Functions el rol
   `Service Account Token Creator` (necesario para generar los tokens de
   acceso de la demo).
3. Crear el proyecto de Apps Script con `clasp`, fijar primero la propiedad
   de script `API_KEY`, ejecutar `setupDemo()` una vez desde el editor de
   Apps Script (crea el calendario de la demo, las carpetas de Drive y la
   hoja de Sheets, y se niega a ejecutarse si `API_KEY` no está fijada
   todavía), y desplegarlo como Web App.
4. Fijar los secretos de Cloud Functions `APPS_SCRIPT_URL` y
   `APPS_SCRIPT_API_KEY` con la URL y la clave de API de ese Web App.
5. Construir y desplegar:
   ```
   npm run build
   firebase deploy
   ```
   `firebase deploy` también pedirá el parámetro de Cloud Functions
   `DEMO_FIREBASE_PROJECT_ID`: el ID del proyecto Firebase de este
   despliegue de la demo. El reinicio nocturno solo borra las cuentas de
   Firebase Auth que no son de la semilla cuando está corriendo en ese
   proyecto; en cualquier otro caso deja todas las cuentas intactas.
6. Lanzar la función de reinicio nocturno una vez a mano para que la demo
   empiece con datos en vez de esperar a su primera ejecución programada.

## Marca

El nombre, el lema, el logo, los colores y el correo de contacto que se
muestran en toda la app salen de `brand.config.json`, en la raíz del
repositorio. `npm run build` (a través de `npm run brand:sync`) lo valida y
se niega a construir, con un mensaje de error claro, si falta un valor o no
es válido — ver `scripts/brand.js` para las comprobaciones y los mensajes
exactos (nombre obligatorio, longitud del lema, un archivo de logo que
exista dentro de `public/`, colores en `#rrggbb` con suficiente contraste
sobre blanco, y un correo de contacto bien formado).

## Más documentación

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (en inglés) — esquema de
  Firestore, flujos y el contrato entre las Cloud Functions y el Apps
  Script.
- [README.md](README.md) — este documento en inglés.
- [docs/MANUAL.es.md](docs/MANUAL.es.md) — manual de usuario.
- [docs/AI_CONTEXT.md](docs/AI_CONTEXT.md) (en inglés) — referencia
  adicional para este código.

## Contacto

- hello@example.com

<!-- ia_lab: ENC-20261105-03 -->
