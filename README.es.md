# Crewtrail

[English](README.md) · **Español**

[![Tests](https://github.com/DemFlax/crewtrail/actions/workflows/tests.yml/badge.svg)](https://github.com/DemFlax/crewtrail/actions/workflows/tests.yml)

**Plataforma de operaciones para empresas de tours.** Una sola herramienta
para el día a día de un negocio de tours: el calendario de tours, qué guía
lleva cada tour, quién está disponible, los cambios de turno entre guías, los
costes de proveedores de cada tour y la factura mensual de cada guía.

**Demo en vivo: https://crewtrail-demo.web.app**: pulsa *Enter as manager* o
*Enter as guide*. No hace falta registrarse; los datos de la demo se
reinician cada noche. La interfaz está en inglés por defecto y tiene selector
de español.

> **En producción:** [Spain Food Sherpas](https://spainfoodsherpas.com) gestiona
> a diario sus food tours de Madrid con su propia versión de Crewtrail. Este
> repositorio es la versión pública: se han quitado las personas reales, las
> reservas y las credenciales, y la demo corre en su propio proyecto de
> Firebase con datos inventados.

## El problema

Una empresa de tours pequeña suele llevar la operación con una plataforma de
reservas, un calendario compartido, hojas de cálculo y muchos mensajes de
chat. El manager pasa horas cada semana asignando guías, persiguiendo
disponibilidades, cuadrando lo pagado a restaurantes y mercados y revisando a
mano las facturas de los guías. Los errores salen caros: un tour sin guía, un
guía cobrado dos veces, un coste de proveedor que nadie apuntó.

## Qué hace Crewtrail

**Para el manager**
- Calendario de todos los tours, con los guías asignados y los tours a los
  que aún les falta uno.
- Asignar guías, dividir grupos grandes en subgrupos con varios guías y
  gestionar las fichas de guías y proveedores.
- Costes de proveedores por tour, con los tickets guardados en Drive y las
  filas escritas en una hoja de Sheets.
- Facturas mensuales de los guías generadas automáticamente el día 1 a partir
  de los tours que hizo cada guía y una tabla de salarios por tamaño de grupo,
  con un flujo de aprobar / rechazar / subir la factura oficial y avisos de
  plazo.
- Avisos cuando un turno de tarde tiene suficientes clientes para abrir un
  segundo y hay un guía libre para él, o cuando un guía retira una
  disponibilidad con la que ya se contaba.

**Para los guías**
- Su propio panel: tours asignados, disponibilidad de mañana y tarde, y sus
  facturas.
- Intercambio de turnos: ofrecer un turno y que otro guía lo reclame, con
  caducidad.
- Registrar los costes de proveedores de un tour que han hecho.

**Funciones solo de la demo**
- Acceso con un clic como manager o como guía.
- *Simulate booking*: crea una reserva aleatoria (tour, fecha, franja y
  número de clientes) en el calendario de la demo, para probar los flujos que
  dependen de reservas sin una fuente de reservas real.
- *Demo inbox*: cada correo que enviaría la app (mensajes al cliente,
  invitaciones, avisos de facturas, alertas) se escribe en una bandeja dentro
  de la app.
- Reinicio cada noche desde un archivo semilla, para que cada visitante
  empiece desde un estado limpio.

En producción, las reservas llegan de [Bookeo](https://www.bookeo.com/) a
través de un escenario de [Make](https://www.make.com/); el código de esa
integración (bloqueo de franjas y tratamiento de resultados) sigue en
`functions/src/` con sus pruebas, pero la demo usa reservas simuladas.

## Tecnología

| Capa | Tecnología |
|---|---|
| Frontend | HTML y módulos de JavaScript sin framework, [Vite](https://vitejs.dev/), [Tailwind CSS](https://tailwindcss.com/), service worker para uso sin conexión, interfaz en inglés y español, tema claro y oscuro |
| Backend | [Firebase](https://firebase.google.com/): Hosting, Authentication con roles en los claims, Firestore con reglas de seguridad, 40 Cloud Functions en Node.js 22 (callable, HTTP y programadas) |
| Google Workspace | Un Web App de Apps Script (Calendar, Drive, Sheets) al que llaman las Cloud Functions como proxy entre servidores, con permisos mínimos |
| Integraciones | Bookeo + webhook de Make (producción), Google Calendar |
| Pruebas | Vitest, Jest + jsdom, `@firebase/rules-unit-testing`, emulador de Firestore, GitHub Actions |

## Arquitectura

```
 Navegador (manager / guía)
        |
        |--servido por-->  Firebase Hosting (HTML/JS estático)
        |
        |--acceso / roles en claims-->  Firebase Auth
        |
        |--lee/escribe directamente (según firestore.rules)-->  Firestore
        |
        |--llama a-->  Cloud Functions (Node.js 22)
                       - funciones callable/HTTP que usa el frontend
                       - funciones programadas (reinicio, facturas, avisos...)
                            |                              |
                            v                              v
                       Firestore                Web App de Apps Script
                       (guides, shifts, vendors,  (calendario, Drive, Sheets)
                        vendor_costs,              - Calendar: tours como eventos
                        guide_invoices,            - Drive: tickets, facturas
                        trade_offers, ...)         - Sheets: filas de costes
```

Modelo de seguridad: el navegador habla directamente con Firestore, así que
el control de acceso vive en `firestore.rules` (por roles, todo denegado por
defecto, y colecciones de sistema que solo escriben las Cloud Functions). Todo
lo que toca dinero, a otros usuarios o Google Workspace pasa por una Cloud
Function.

Más detalle (esquema de Firestore, flujos principales y el contrato entre
Cloud Functions y Apps Script) en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Pruebas

Unas 500 pruebas automáticas, que
[GitHub Actions](.github/workflows/tests.yml) ejecuta en cada push:

| Batería | Qué cubre | Comando |
|---|---|---|
| Cloud Functions (Vitest) | Facturas, tramos de salario, turnos, intercambios, avisos, integración de reservas, reinicio y simulación de la demo | `npm run test:functions` |
| Web (Jest + jsdom) | Acceso, panel del guía, pantallas del manager, detalle de tour, contrato con Apps Script | `npm run test:web` |
| Emulador de Firestore | Reglas de seguridad para cada rol y pruebas de integración contra un Firestore real | `npm run test:emulators` |

`npm test` ejecuta las dos primeras; la del emulador necesita
`firebase-tools` y Java 11+.

## Montarla tú

En [docs/SETUP.es.md](docs/SETUP.es.md) está cómo ejecutarla en local con los
emuladores de Firebase y cómo desplegar tu propia copia. La marca (nombre,
logo, colores y correo de contacto) se cambia en un solo archivo,
`brand.config.json`.

## Documentación

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): esquema, flujos y contratos
  (en inglés).
- [docs/SETUP.es.md](docs/SETUP.es.md): instalación local y despliegue.
- [docs/MANUAL.es.md](docs/MANUAL.es.md): manual de usuario.
- [docs/AI_CONTEXT.md](docs/AI_CONTEXT.md): referencia del código para
  asistentes de programación con IA (en inglés).

## Autor

Diseñada, construida y mantenida por [@DemFlax](https://github.com/DemFlax)
para una operación de tours real. El desarrollo parte de especificaciones y
usa agentes de programación con IA: cada cambio empieza con una
especificación escrita y pruebas de aceptación selladas, lo construye un
agente y lo revisa otro de un proveedor distinto.
