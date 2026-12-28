# Crewtrail — instalación local y despliegue

Volver al [README](../README.es.md) · [English](SETUP.md)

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
   `APPS_SCRIPT_URL not configured` (`functions/src/shared.js:64`).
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
   `firebase deploy` pide además el secreto `MAKE_WEBHOOK_URL`, que solo usa
   la integración de reservas de producción y la demo no ejecuta: vale
   cualquier valor de relleno.
5. Desplegar (también ejecuta `npm run build`):
   ```
   firebase deploy
   ```
   `firebase deploy` también pedirá el parámetro de Cloud Functions
   `DEMO_FIREBASE_PROJECT_ID`: el ID del proyecto Firebase de este
   despliegue de la demo. El reinicio nocturno solo borra las cuentas de
   Firebase Auth que no son de la semilla cuando está corriendo en ese
   proyecto; en cualquier otro caso deja todas las cuentas intactas.
6. Lanzar la función de reinicio nocturno una vez a mano para que la demo
   empiece con datos en vez de esperar a su primera ejecución programada.

## Publicar la demo en vivo

Solo para quien mantiene https://crewtrail-demo.web.app. Cada
`firebase deploy` a ese proyecto ejecuta antes `scripts/deploy-guard.js`, que
compara la versión nueva con la publicada y se para si se perdería algo. La
comparación la hace una herramienta que no está en este repositorio; sin ella
no se puede publicar la demo en vivo. `publicar.json` dice qué se compara. La
web dice su commit en `/publicado.json`; las funciones y las reglas se apuntan
en etiquetas `empezado/<parte>/<fecha>` y `publicado/<parte>/<fecha>`, que no
se mueven ni se borran. En cualquier otro proyecto de Firebase no se
hace nada de esto. El proyecto de Apps Script queda fuera.

## Marca

El nombre, el lema, el logo, los colores y el correo de contacto que se
muestran en toda la app salen de `brand.config.json`, en la raíz del
repositorio. `npm run build` (a través de `npm run brand:sync`) lo valida y
se niega a construir, con un mensaje de error claro, si falta un valor o no
es válido — ver `scripts/brand.js` para las comprobaciones y los mensajes
exactos (nombre obligatorio, longitud del lema, un archivo de logo que
exista dentro de `public/`, colores en `#rrggbb` con suficiente contraste
sobre blanco, y un correo de contacto bien formado).

