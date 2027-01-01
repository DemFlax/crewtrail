# Crewtrail — manual de usuario

Este manual describe cada pantalla de la app tal como se comporta hoy: para
qué sirve cada pantalla, qué hace cada opción, cómo se comporta en cada
estado, los mensajes que puede ver un usuario y qué hacer con ellos. Para la
instalación y el despliegue, ver [SETUP.es.md](SETUP.es.md) y
[docs/ARCHITECTURE.md](ARCHITECTURE.md). Los textos citados están copiados
del código; cuando un texto difiere de este manual, manda el código (citado
como `archivo:líneas`).

## Quién usa la app

- *Un manager* dirige el día a día del negocio de tours: el calendario,
  qué guía lleva cada tour, los registros de guías y proveedores, los
  costes de proveedores y las facturas mensuales de los guías.
- *Un guía* ve los tours que tiene asignados, fija su disponibilidad de
  la mañana, intercambia turnos con otros guías y sigue sus propias
  facturas.
- *Un visitante de la demo* (cualquiera que pruebe esta versión pública)
  entra con cualquiera de los dos roles con un clic desde la página de
  acceso, sin tener cuenta propia.
- *Quien reutilice este proyecto* edita `brand.config.json` (el nombre, el
  lema, el logo, los colores y el correo de contacto que se ven en toda la
  app) y `functions/demo-data/seed.json` (los guías, tours, proveedores y
  reservas de la demo) antes de construir y desplegar; ver "Personalizar la
  marca y los datos de la demo" más abajo.

## Acceso

### Página de acceso (`public/login.html`)

Encima del formulario normal hay dos botones de acceso de un clic:

- `#demo-login-manager` — "Enter as manager" (`public/login.html:36`).
- `#demo-login-guide` — "Enter as guide" (`public/login.html:37`).

Al pulsar cualquiera de los dos, se desactivan los dos botones de la demo y
el botón "Sign In" (`public/login.html:118-126`, `beginSignIn`) y la
etiqueta del botón pulsado cambia a "Signing in…"
(`public/login.html:149`). El clic llama a la función `demoSignIn` con
`{ role }` (`functions/src/demo-auth.js`), entra con el token
personalizado recibido y redirige según el rol a `/manager.html` o
`/guide.html` (`public/login.html:138-143`, `redirectForRole`). Si falla,
se reactivan los dos botones de la demo y "Sign In", y la página muestra
"Could not sign in to the demo. Try again."
(`public/login.html:156-159`).

Debajo de los botones de la demo, el formulario normal de "Email"/
"Password" entra con `signInWithEmailAndPassword`. Mientras espera la
respuesta, el botón **Sign In** siempre dice "Iniciando..." — esa etiqueta
está escrita en español en el código y aparece igual aunque la página esté
en inglés (`public/login.html:172`). Si falla, muestra uno de estos
mensajes: "Incorrect email or password", "User not found", "Too many
attempts. Try again later", o, para cualquier otro error, el mensaje propio
del error — que por defecto es "Sign in failed"
(`public/login.html:180-190`), o "Role not configured" si la cuenta no
tiene el claim `manager` ni `guide` (`public/login.html:142`,
`redirectForRole`). Un enlace **Forgot your password?** lleva a
`forgot-password.html`.

En español, los botones de la demo dicen "Entrar como manager" / "Entrar
como guía", la etiqueta de espera es "Entrando…" y el error es "No se ha
podido entrar en la demo. Inténtalo de nuevo." (`public/login.html:109-111`).

### Recuperar contraseña (`public/forgot-password.html`)

El título dice "Reset Password" con el subtítulo "Enter your email to
receive a reset link", un solo campo "Email" y un botón **Send Reset
Link**; un enlace **← Back to sign in** vuelve a `login.html`
(`public/forgot-password.html:30-31,58,69`). Enviarlo con el campo vacío
muestra "Please enter your email" sin llamar al servidor
(`public/forgot-password.html:111`). En otro caso, el botón se desactiva,
su etiqueta pasa a "Sending..." y un indicador debajo muestra "Creating
reset link..." (`public/forgot-password.html:64,69,116`) mientras llama a
la función `requestPasswordReset` con `{ email }`
(`functions/src/demo-auth.js`) en vez de enviar un correo real:

- para una cuenta normal, la función genera el enlace de recuperación con
  `getAuth().generatePasswordResetLink` y lo escribe en la bandeja de la
  demo (ver "Bandeja de la demo" más abajo) en vez de enviarlo por correo,
  y la página muestra "Reset link sent to the demo inbox."
  (`public/forgot-password.html:125`, `functions/src/demo-auth.js:75`);
- para una de las cuentas de la semilla no hace nada y devuelve "Demo
  accounts cannot change their password." (`functions/src/demo-auth.js:56`),
  que se muestra tal cual en la página;
- para un correo mal escrito muestra "Invalid email"
  (`public/forgot-password.html:143`, `functions/src/demo-auth.js:79`);
- para cualquier otro fallo — incluido un correo sin cuenta, porque el
  mapeo de errores propio de la página
  (`public/forgot-password.html:138-148`) no reconoce el código de error
  que de verdad devuelve una función invocable en ese caso — muestra
  "Could not create a reset link. Try again."
  (`public/forgot-password.html:133`, `functions/src/demo-auth.js:80`).

La página muestra un aviso de éxito o de error en los recuadros
`#success`/`#error` (`public/forgot-password.html:34`).

### Fijar contraseña (`public/set-password.html`) y terminar el registro (`public/completar-registro.html`)

`set-password.html` comprueba el código de recuperación o de invitación del
enlace (`verifyCode`, `public/set-password.html:384-413`) y muestra un
panel "The link has expired" si ya no es válido
(`public/set-password.html:25-77`, `#expired-section`); si es válido,
muestra el formulario de contraseña. Tras una invitación de guía
correcta, muestra una pantalla de bienvenida con una cuenta atrás hasta
redirigir al panel del guía (`showGuideWelcomeInterstitial`,
`startGuideRedirectCountdown`, `public/set-password.html:284-287`, `public/set-password.html:289-303`, `public/set-password.html:305-320`).

`completar-registro.html` termina el registro de un guía a partir de un
enlace de invitación por correo: "Verifying your invitation..." mientras
comprueba el enlace, y después "Registration complete!" y "Redirecting to
your dashboard..." o un error (`public/completar-registro.html:23-40`,
`handleEmailLink`, `public/js/completar-registro.js:18-104`). Todo enlace
de invitación o de recuperación de contraseña que usan estas dos páginas se
escribe en la bandeja de la demo, nunca se envía por correo
(`functions/src/guides-auth.js`, `functions/src/demo-auth.js`).

## Pantallas del manager

Todas las páginas del manager comparten un menú superior
(`public/js/manager-menu.js`, `initMenu`) con enlaces a Calendario,
Asignaciones, Pendientes, Guías, Vendors, Facturas y Bandeja de la demo, un
selector de idioma, un selector de tema y un botón **Salir**
(`public/js/manager-i18n.js:13`, `public/js/manager-i18n.js:26`) que cierra la sesión y vuelve a
`/login.html`.

### Calendario (`public/manager.html`)

La pantalla principal del manager: un calendario mensual de turnos
(`public/js/manager-dashboard.js`, `loadCalendar`/`renderCalendar`), con un
filtro de guía y un filtro de estado (`initFilters`). Cada día muestra una
insignia por franja; al pulsar un turno se abren las acciones de asignar o
desasignar (`handleShiftAction`,
`public/js/manager-dashboard.js:596-695`), que muestran un aviso emergente
al terminar, con éxito o con fallo (`showToast`,
`public/js/manager-dashboard.js:697-707`). Hasta que Calendar
confirma la invitación del guía, también si la página se cerró a medias o la
invitación falló, el turno sale en ámbar («⏳ SIN INVITAR») y ofrece
«✉ Enviar invitación». En pantallas estrechas, el
calendario se convierte en un acordeón por fecha
(`renderMobileAccordion`).

Un botón **Simulate booking** (`#simulate-booking`,
`public/manager.html:213`) solo se ve con el rol de manager
(`public/js/demo-simulate.js:40-44`). Al pulsarlo:

1. se desactiva el botón y aparece "Creating booking…" a su lado
   (`#simulate-status`, `renderSimulateStatus`,
   `public/js/demo-simulate.js:16-27`);
2. se llama a la función `simulateBooking` (solo manager; aplica un límite
   de 20 reservas simuladas por hora en todo el sitio,
   `functions/src/demo-simulate.js`);
3. si sale bien, se reactiva el botón y aparece "Booking created: `<tour>`
   on `<AAAA-MM-DD>` at `<HH:MM>`." en verde (`--t-exito`); la nueva
   reserva aparece en el calendario al momento, pero sus dos mensajes al
   cliente (ver "Bandeja de la demo" más abajo) no aparecen en la bandeja
   hasta su hora programada, 18 horas antes y 12 horas después del tour —
   como la reserva es como mínimo para mañana, ninguno de los dos se ve
   todavía (`functions/src/demo-mail.js:19-43`,
   `public/js/demo-inbox.js:44`);
4. si falla, aparece "Could not create the booking. Try again." en rojo;
   si lo que falló fue el límite de 20 por hora, aparece en su lugar
   "Booking limit reached (20 per hour). Try again later.".

En español el botón dice "Simular reserva" y los mensajes son "Creando
reserva…", "Reserva creada: `<tour>` el `<AAAA-MM-DD>` a las `<HH:MM>`.",
"No se ha podido crear la reserva. Inténtalo de nuevo." y "Límite de
reservas alcanzado (20 por hora). Inténtalo más tarde."
(`public/js/demo-simulate.js:8-13`).

### Asignaciones (`public/manager-assignments.html`)

Lista los tours asignados de un mes/año, filtrables por guía
(`public/js/manager-assignments.js`, `initFilters`, `loadAssignments`).
Estados: "Loading assignments..." mientras carga
(`public/manager-assignments.html:287-288`), y un estado vacío "No
assignments" / "No assigned tours were found for this period."
(`public/manager-assignments.html:300-303`) cuando la lista filtrada está
vacía. Cada tarjeta se puede expandir o contraer (`toggleAssignment`,
`public/js/manager-assignments.js:371-378`) para ver la lista de
invitados, con una acción **Copiar teléfono** que muestra el aviso
"Teléfono copiado" (`public/js/manager-assignments.js:391`). Un botón
**Gestionar varios guías** (`createTourGuideGroupButton`,
`public/js/manager-assignments.js:365`,
`public/js/tour-guide-group-manager.js`) abre una ventana para repartir
los invitados de un tour entre subgrupos de varios guías — ver "Subgrupos
de guías" más abajo.

### Tours pendientes (`public/manager-unassigned-tours.html`)

Lista los tours que todavía necesitan un guía
(`public/js/manager-unassigned-tours.js`, `loadUnassignedTours`), con la
lista de guías disponibles para cada tour en su fecha/franja
(`getAvailableGuides`, `isGuideAvailableForTour`). "Loading tours..."
mientras carga; cuando no queda ninguno pendiente muestra "Everything
assigned!" / "No tours pending assignment" con un enlace
**Back to Dashboard** (`public/manager-unassigned-tours.html:260-267`). Asignar un
guía desde esta pantalla ejecuta la misma transacción y la misma llamada al
Apps Script que el flujo de asignación del calendario (`assignGuide`,
`public/js/manager-unassigned-tours.js:529-695`), y muestra "¡Tour asignado
correctamente!" o, si la invitación de Google Calendar del guía falló
mientras la asignación en sí se guardó, "Tour asignado en el sistema, pero
NO se pudo añadir al Google Calendar del guía. En el calendario
del panel principal, abre su turno y pulsa «Enviar invitación»." (`public/js/manager-unassigned-tours.js:37-38,628-637`). Cada
tour pendiente tiene también un botón **Gestionar varios guías**
(`public/js/manager-unassigned-tours.js:514`,
`public/js/tour-guide-group-manager.js`) — ver "Subgrupos de guías" más
abajo.

### Subgrupos de guías

El botón **Gestionar varios guías**, tanto en Asignaciones como en Tours
pendientes, abre una ventana titulada "Guías y subgrupos"
(`public/js/tour-guide-group-manager.js:5-16,40-50`) mientras muestra "Cargando
disponibilidad…". Explica "Selecciona los guías y los pax de cada
subgrupo. La suma debe coincidir con el total del evento.", muestra el
total de "Pax del evento" y deja elegir guías y un número de pax por
subgrupo, con un acceso directo **Repartir pax por igual**; cada fila de
guía puede mostrar "Tiene otro tour", "Guía inactivo" o "No disponible o
sin turnos" en vez de poder elegirse, y una fila ya sincronizada muestra
"Invitado en Calendar; aún sin turno en la app". El botón **Guardar
reparto** está desactivado hasta que los "Pax repartidos" coincidan con el
total del evento ("Introduce pax enteros entre 1 y 99 para cada guía. La
suma debe coincidir con el evento." si no, o "Calendar no indica un total
de pax válido. Corrige los pax del evento antes de guardar." si el propio
evento no tiene un total usable); guardar sin ningún guía elegido pregunta
"Vas a retirar todas las asignaciones de este evento. ¿Continuar?". Si
sale bien muestra "Reparto guardado e invitaciones sincronizadas.", o "No
hay guías disponibles." si no hay nada que asignar; si no se pudieron
enviar todas las invitaciones de Calendar muestra "El reparto está guardado
en la app. Quedan invitaciones o retiradas pendientes en Calendar; puedes
reintentarlas." con un botón **Reintentar Calendar**, y un evento que se
está sincronizando en ese momento muestra "Se está sincronizando este
evento. Espera y recarga el reparto." con un botón **Recargar
disponibilidad**. Cualquier otro fallo muestra "No se pudo completar la
operación." (`public/js/tour-guide-group-manager.js:5-16`).

### Detalle del tour (`public/tour-details.html`)

Se abre desde el calendario o desde los tours pendientes para un evento
concreto: muestra los datos de los clientes del tour
(`getTourGuestDetails`), con una acción **Copiar teléfono** que muestra
"Teléfono copiado". Mientras carga muestra "Cargando detalles...". Una
cuenta de guía inexistente o inactiva muestra "Error" con, respectivamente,
un fallo genérico o "Cuenta inactiva". Una carga fallida muestra uno de:
"Sesión expirada" / "Tu sesión ha expirado. Redirigiendo..." (y vuelve a la
página de acceso); "Tour no encontrado" / su mensaje; "Conexión lenta" / su
mensaje, con un botón **Reintentar**; o "Error al cargar detalles" / "No
pudimos conectar. Intenta de nuevo.", también con **Reintentar**
(`handleError`, `showErrorState`, `public/js/tour-details.js:1661-1694`).
Una franja horaria no estándar muestra "⚠️ Horario no estándar detectado.
Verifica con el manager." (`public/js/tour-details.js:911`).

El manager o el guía asignado pueden registrar los costes de proveedores de
ese turno con un importe por proveedor y una foto de ticket opcional
(`renderVendorCostsForm`, `handleVendorCostsSubmit`,
`public/js/tour-details.js:906-979`, `public/js/tour-details.js:981-1013`,
`public/js/tour-details.js:1015-1101`, `public/js/tour-details.js:1103-1144`,
`public/js/tour-details.js:1146-1148`, `public/js/tour-details.js:1150-1183`,
`public/js/tour-details.js:1185-1197`, `public/js/tour-details.js:1199-1212`,
`public/js/tour-details.js:1214-1230`,
`public/js/tour-details.js:1232-1579`). Enviarlo antes de que pasen 2,5
horas desde el inicio del tour muestra "Solo puedes registrar costes 2.5
horas después del tour. Quedan `<n>`h."; sin pax muestra "El número de PAX
es obligatorio (1-99)"; sin importe y foto de ningún proveedor muestra
"Debes registrar al menos un vendor con importe y foto"; un proveedor que
ya registró otra persona muestra "Todos los vendors seleccionados ya
estaban registrados. No hay nuevos vendors para guardar." o, si solo
algunos lo estaban, "Algunos vendors seleccionados ya estaban registrados y
se omitirán en este envío." Una foto de ticket duplicada muestra "Archivo
duplicado", una que no se puede leer muestra "Error leyendo archivo", y una
de más de 20MB muestra "Archivo demasiado grande (max 20MB)" (este texto
está escrito en español en el código y se ve igual en la versión en
inglés, `public/js/tour-details.js:1157`). Si sale bien muestra "✅ Costes
guardados correctamente" en una ventana de resultado titulada "Éxito";
cualquier otro fallo muestra su mensaje en una ventana titulada "Error" —
"Error al guardar costes: `<detalle>`" para uno inesperado
(`showResultModal`, `public/js/tour-details.js:1788-1832`). Las fotos de
los tickets se comprimen en el navegador antes de subirlas
(`compressImage`, `public/js/tour-details.js:1585-1632`).

### Guías (`public/manager-guides.html`)

Un directorio de guías (`public/js/manager-guides.js`, `loadGuides`,
`createGuideCard`). El botón **Crear Guía** (`guides.createButton`,
`public/js/manager-guides.js:24`, `public/js/manager-guides.js:58`) abre un formulario con los
campos Nombre, Email, Teléfono, DNI, Dirección y Cuenta bancaria
(`public/manager-guides.html:205-283`); al enviarlo se crea el guía y se
manda una invitación, que se escribe en la Bandeja de la demo en vez de
enviarse por correo, y muestra "Guía creado correctamente" (o "Error: Ya
existe un guía con ese email (activo)" si ya existe, "Guía reactivado
correctamente" si ese guía existente estaba inactivo, o "Error al guardar
guía" para cualquier otro fallo); editarlo muestra "Guía actualizado
correctamente"; eliminarlo muestra "Eliminando guía..." y luego "Guía
eliminado correctamente", o "Guía no encontrado"/"Error al cargar
guía"/"Error al eliminar guía" (`public/js/manager-guides.js:21-54,46-50`).
Junto al título se muestra el número de guías (`updateGuidesCount`). Cada
tarjeta tiene un botón **Ver como** (`guides.viewAs`,
`public/js/manager-guides.js:37,71,175`, `window.impersonateGuide`) que
abre `guide.html` para ese guía con `?impersonate=<guideId>` en la URL; el
panel del guía muestra entonces, en español, un aviso amarillo "Viendo
como: `<nombre del guía>`" con un botón **Volver al Manager**
(`showImpersonationBanner`, `public/js/guide-dashboard.js:50,84-85,151-169`).
El mismo parámetro `impersonate` sigue al manager a `tour-details.html`,
`my-invoices.html` y `guide-trades.html`, cada una con su propio aviso
equivalente ("Viendo facturas de:", "Viendo intercambios de:")
(`public/js/guide-invoices.js:98,173-175`,
`public/js/guide-trades.js:109-110,214-216`).

### Vendors (`public/manager-vendors.html`)

Un directorio de proveedores con tarjetas que se reordenan arrastrando
(`public/js/manager-vendors.js`, `handleDragStart`/`handleDrop`/
`reorderVendors`). **Crear Vendor** (`vendors.createButton`,
`public/js/manager-vendors.js:23`, `public/js/manager-vendors.js:69`) abre
un formulario (Nombre, CIF, Dirección, Email, que muestra "Nombre
requerido" si se deja en blanco); cada tarjeta se puede editar o desactivar
(con una ventana de confirmación, "Confirmar desactivación" /
**Desactivar** (`vendors.confirmTitle`, `vendors.confirmAction`,
`public/js/manager-vendors.js:60-61`, `public/js/manager-vendors.js:106-107`)).
Crear, editar o desactivar un vendor muestra "Vendor creado correctamente",
"Vendor actualizado correctamente" o "Vendor desactivado correctamente", o
"Error al guardar vendor"/"Error al desactivar vendor" si falla
(`public/js/manager-vendors.js:52-66`). **Costes** (`vendors.costs`,
`public/js/manager-vendors.js:45`, `public/js/manager-vendors.js:91`) abre
una tabla de costes de ese proveedor filtrable por mes/año, con "Cargando
costes..." mientras carga ("Error al cargar costes" si falla), un estado
vacío "No hay costes registrados para este vendedor" / "Los costes
aparecerán cuando los guías los registren" (`public/js/manager-vendors.js:81-82,54`),
y un botón **Exportar CSV** (`vendors.filters.export`, `exportCostsCSV`,
`public/js/manager-vendors.js:552-586`) que muestra "No hay datos para
exportar" si no hay nada, o "CSV exportado correctamente".

### Facturas (`public/manager-invoices.html`)

La pantalla de revisión mensual de las facturas de los guías
(`public/js/manager-invoices.js`). `loadInvoices`/`renderInvoices` listan
la factura de cada guía del mes elegido con sus tours
(`renderToursTable`); el manager puede editar el pago de un tour antes de
aprobar (`updateTourField`, `deleteTour`, `updateModalTotal`), aprobar una
factura con o sin PDF subido (`approveCurrentInvoice`,
`ensureApproveWithoutInvoiceButton`), o reenviar el aviso a contabilidad
(`ensureResendAccountingButton`). Mientras una factura sigue en revisión del
manager o fue rechazada, un botón **Actualizar** (`refreshBtn`,
`public/manager-invoices.html:384-391`,
`public/js/manager-invoices.js:101,186,625-630`) vuelve a calcular los
costes de la factura y muestra "No se encontraron nuevos datos" si no hubo
cambios; un botón **Enviar a Guía para Aprobación** (`sendToGuideBtn`,
`public/manager-invoices.html:396-399`) manda la lista de tours editada de
vuelta al guía para su aprobación ("Reporte enviado al guía
correctamente"); un botón **Rechazar Factura** (`rejectBtn`,
`public/manager-invoices.html:362-369`) pide un motivo de rechazo y
muestra "✓ Factura rechazada. El guía recibirá un email." Un botón
**Generar reportes mes anterior** (`generatePrevMonthBtn`,
`public/js/manager-invoices.js:81`, `public/js/manager-invoices.js:170`)
lanza el mismo cálculo que corre la tarea nocturna, para el mes anterior
(`initGenerateInvoicesButton`, `getPreviousMonthString`), y muestra "Se han
generado `<n>` reportes para el mes `<mes>`." o "No se han generado nuevos
reportes para `<mes>`."

### Bandeja de la demo (`public/manager-inbox.html`)

Todo mensaje que la app enviaría por correo — recuperaciones de
contraseña, invitaciones de guías, los dos mensajes al cliente que crea una
reserva, avisos de facturas, alertas de disponibilidad y de segundo turno —
aparece aquí en su lugar (`public/js/demo-inbox.js`, `renderInbox`). Tiene
cuatro estados:

- *cargando* — "Loading messages…";
- *vacío* — "No messages yet. Emails sent by the demo appear here.";
- *error* — "Could not load the inbox. Reload the page to try again.";
- *con datos* — una fila por mensaje, del más nuevo al más antiguo, con el
  destinatario, el asunto y la fecha; al pulsar una fila se expande y
  muestra el cuerpo. Mientras se queda abierta, la lista se vuelve a pintar
  cada 30 segundos (`public/js/demo-inbox.js:108`), que es como un mensaje
  se hace visible en cuanto llega su hora de `sendAt`, sin recargar la
  página.

Solo se muestran los mensajes cuyo `sendAt` es anterior o igual a ahora
(`public/js/demo-inbox.js:44`): los dos mensajes al cliente de una reserva
no son "confirmaciones" — se escriben con `sendAt` 18 horas antes y 12
horas después de que empiece el tour (`functions/src/demo-mail.js:19-43`),
así que quedan ocultos hasta entonces en vez de aparecer en el momento en
que se crea la reserva. En español: "Cargando mensajes…", "Aún no hay
mensajes. Los correos que envía la demo aparecen aquí." y "No se ha podido
cargar la bandeja. Recarga la página para intentarlo de nuevo."
(`public/js/demo-inbox.js:8-10`).

#### Asuntos de los correos

Cada asunto de abajo es exactamente lo que muestra un mensaje en la
bandeja; cuál de los dos mensajes al cliente es, y cuándo, está en el
párrafo anterior.

| Asunto | Cuándo se escribe |
|---|---|
| `Tomorrow's tour in <ciudad> - <marca>` | El mensaje "antes del tour" de una reserva (`functions/src/demo-mail.js:40`). |
| `Hope you had a great time yesterday` | El mensaje "después del tour" de una reserva (`functions/src/demo-mail.js:41`). |
| `Reset your <marca> password` | Un enlace de recuperación de contraseña, desde "Recuperar contraseña" o una invitación de guía (`functions/src/demo-auth.js:71`). |
| `Invitation - <marca>` | La invitación de un guía nuevo para fijar su contraseña (`functions/src/guides-auth.js:58`). |
| `⚠️ Error creating guide - <email>` | Se envía al manager cuando crear una cuenta de guía falla a mitad de camino (`functions/src/guides-auth.js:256`). |
| `Reactivation - <marca>` | Se reactiva un guía desactivado (`functions/src/guides-auth.js:344`). |
| `New invitation - <marca>` | Se reenvía el enlace de invitación de un guía (`functions/src/guides-auth.js:454`). |
| `No guide available for the second slot · <fecha>` | El último guía disponible bloqueó una tarde que todavía tiene un posible tour de segundo turno (`functions/src/guide-availability.js:140`). |
| `Review possible second slot (<fecha>): <n> guests in slot A` | La comprobación nocturna de segundo turno encuentra una franja A ocupada con una franja B libre (`functions/src/second-turn-alerts.js:136`). |
| `<n> invoice(s) not uploaded - Deadline passed` | Se envía al manager cuando los guías no suben su factura dentro del plazo de 48 horas (`functions/src/cron-vendor-checks.js:60`). |
| `⚠️ Missing cost records: <tour> (<fecha>)` | Recuerda a un guía que no ha registrado los costes de proveedores de un tour pasado (`functions/src/cron-vendor-checks.js:165`). |
| `ℹ️ Shift generation <mes> - No active guides` | El generador mensual de turnos no encontró ningún guía activo (`functions/src/shifts.js:222`). |
| `❌ Critical error generating shifts <mes>` | El generador mensual de turnos falló (`functions/src/shifts.js:358`). |
| `❌ Error generating reports <mes>` | El generador mensual de facturas falló (`functions/src/guide-invoices.js:166`). |
| `Report generation summary <mes>: <n> created[ with issues]` | Se envía al manager cuando termina el generador mensual de facturas (`functions/src/guide-invoices.js:382`). |
| `Service Report <mes> - Review required` | El reporte mensual de un guía está listo para que el guía lo revise (`functions/src/guide-invoices.js:647`). |
| `Report approved - Upload your VERIFACTU invoice` | El guía aprobó su reporte y ahora debe subir el PDF (`functions/src/guide-invoices.js:733`). |
| `Report rejected by guide: <guía>` | Se envía al manager cuando un guía rechaza su reporte (`functions/src/guide-invoices.js:825`). |
| `Invoice pending review: <guía> - <mes>` | Se envía al manager en cuanto un guía sube su PDF (`functions/src/guide-invoices.js:938`). |
| `Guide invoice <guía> - <mes>` | Se envía a contabilidad cuando el manager aprueba una factura (`functions/src/guide-invoices.js:1121`). |
| `Invoice <mes> approved ✓` | Se envía al guía cuando su factura se aprueba (`functions/src/guide-invoices.js:1149`). |
| `⚠️ Invoice <mes> rejected - Action required` | Se envía al guía cuando su factura se rechaza (`functions/src/guide-invoices.js:1269`). |
| `[Resend] Guide invoice <guía> - <mes>` | El manager reenvía el aviso a contabilidad (`functions/src/guide-invoices.js:1363`). |

## Pantallas del guía

### Panel (`public/guide.html`)

El HTML propio de la página dice "Upcoming Assignments" y "Shift Calendar"
(`public/guide.html:170,195`), pero el script que la pinta los renombra de
inmediato a "Mis Próximas Asignaciones" y "Calendario de Turnos"
(`loadUpcomingAssignments`, `public/js/guide-dashboard.js:22-24,177-178,261-317`)
y un calendario mensual (`loadCalendar`/`renderCalendar`), filtrable por
mes, año y estado. En una franja `MAÑANA` libre, el guía puede marcarse
como no disponible con un botón **BLOQUEAR** (`lockShift`,
`createShiftButton`, `public/js/guide-dashboard.js:453-471,501-521`); una
vez bloqueada, la misma franja muestra un botón **BLOQUEADO** que llama a
`unlockShift` para volver a dejarla disponible. Cuando las tres franjas de
tarde (`T1`/`T2`/`T3`) de un día están libres, un único botón **BLOQUEAR
TARDE** las bloquea de una vez (`lockAfternoon`, `createAfternoonButton`,
`public/js/guide-dashboard.js:473-499,545-547,553-571`); bloquear la tarde
primero pide confirmación en una ventana titulada "Tenemos un posible tour
para ti", que se puede saltar eligiendo "Me interesa" o confirmar con
"Bloquear igualmente" → "¿Confirmas que quieres bloquear esta tarde?" →
"Confirmar bloqueo" (`confirmAfternoonBlock`,
`public/js/guide-availability-warning.js:2-7`). Una franja o tarde ya
asignada muestra un botón desactivado **ASIGNADO** y el guía no puede
cambiarla; una tarde cuyos tres turnos tienen estados distintos muestra un
botón desactivado **MIXTO**. Bloquear o desbloquear muestra un aviso
"Turno bloqueado"/"Turno desbloqueado"/"Tarde bloqueada"/"Tarde
desbloqueada", o "Error" si falla
(`public/js/guide-dashboard.js:39-46,573-581`).

### Intercambios (`public/guide-trades.html`)

El mercado de intercambio de turnos (`public/js/guide-trades.js`). Un guía
puede:

- *crear* una oferta sobre uno de sus propios turnos asignados, como
  **Giveaway** (otro guía lo toma) o como **Switch** (se intercambia por
  uno de sus propios turnos) — `#create-type-giveaway`/`#create-type-switch`
  (`public/guide-trades.html:263-266`), `handleCreateOffer`;
- recorrer el mercado y *reclamar* una oferta abierta de Giveaway o de
  Switch (`handleClaimGiveaway`, `handleClaimSwitch`);
- *cancelar* su propia oferta abierta (`handleCancelOffer`).

El mercado se puede filtrar por tipo: "Todos", "Solo Giveaway", "Solo
Switch" (`[data-type-filter]`, `updateTypeFilterButtons`,
`public/js/guide-trades.js:1182-1184`). Cada oferta muestra una
cuenta atrás hasta su caducidad (`formatRemainingTime`); las ofertas
caducan solas (`expireTradeOffers`, una función programada,
`functions/src/trades.js`). Crear una o varias ofertas muestra "Oferta
publicada correctamente" o "`<n>` tours publicados"; cancelar la propia
oferta muestra "Oferta cancelada" (`public/js/guide-trades.js:24,54,72,1382-1425,1427-1447`).
Reclamar un Giveaway o un Switch abre una ventana de resultado titulada
"Intercambio realizado", que dice "Has reclamado `<tour>`" o "Has
intercambiado `<tour reclamado>` por `<tour ofrecido>`"; cualquier fallo al
crear, reclamar o cancelar muestra el mensaje del servidor, y un fallo al
reclamar abre en su lugar una ventana titulada "No se pudo completar el
intercambio" (`showTradeResultOverlay`,
`public/js/guide-trades.js:56-60,161-165,554-602,1449-1480,1482-1530`). En el modo de
solo lectura del manager ("Viendo intercambios de:"), intentar cancelar una
oferta muestra "El modo manager es solo lectura" en su lugar.

### Mis facturas (`public/my-invoices.html`)

Tres secciones para el guía que ha iniciado sesión — "Reportes Pendientes
de Revisión", "Esperando Subir Factura" e "Historial de Facturas" —
sustituyen a los títulos estáticos "Reports Pending Review"/"Waiting for
Invoice Upload"/"Invoice History" de la propia página al cargar
(`public/my-invoices.html:151-173`, `public/js/guide-invoices.js:27-29`);
sus estados vacíos dicen "No tienes reportes pendientes", "No tienes
facturas pendientes de subir" y "No hay historial de facturas"
(`public/js/guide-invoices.js:30-32`). Una factura se genera
automáticamente el día 1 del mes a partir de los costes de proveedores que
el guía registró el mes anterior (ver "Day-1 guide invoices" en
`docs/ARCHITECTURE.md`). Un botón **Ver Detalle** abre una ventana con los
datos del guía, una tabla de los tours de ese mes y el total sin IVA
(`openInvoiceModal`, `public/js/guide-invoices.js:452-549`). Mientras el
reporte espera la revisión del guía muestra los botones **Aprobar
Reporte** y **Rechazar Reporte**; aprobar muestra "Reporte aprobado. Ahora
sube tu factura oficial." y lo pasa a "Esperando Subir Factura", donde un
botón **Subir Factura Oficial (PDF)** (solo PDF, máximo 5MB) pide al guía
confirmar el importe exacto que figura en ese PDF antes de aceptarlo ("El
total ingresado no coincide con el reporte" si no coincide) y luego
muestra "Factura subida correctamente"; rechazar pide un motivo y muestra
"Reporte rechazado correctamente". Una factura aprobada puede mostrar
"⚠️ Factura eliminada de Drive" cuando la demo no tiene un PDF real para
esa factura (solo en las facturas de la semilla — ver "Personalizar la
marca y los datos de la demo" más abajo) en vez de un botón activo
**Descargar factura (PDF)**. Los PDF son privados: solo los descargan el guía de
la factura y el manager.

## Personalizar la marca y los datos de la demo

### Marca (`brand.config.json`)

El archivo `brand.config.json`, en la raíz del repositorio, tiene seis
campos: `name`, `tagline`, `logo`, `primaryColor`, `accentColor` y
`contactEmail`. Lo valida `validateBrand`/`loadBrand`
(`scripts/brand.js:22-59,61-66`); `npm run build` ejecuta esta comprobación
primero (a través de `npm run brand:sync`) y para la construcción,
imprimiendo cada mensaje de abajo, uno por línea, sin publicar nada si el
archivo no es válido:

| Mensaje | Cuándo |
|---|---|
| `brand.config.json: invalid JSON` | El archivo no se puede interpretar como JSON (`scripts/brand.js:64`). |
| `brand.config.json: "name" is required` | `name` falta, está vacío o no es una cadena de texto. |
| `brand.config.json: "name" must be 1-40 characters` | `name` tiene más de 40 caracteres. |
| `brand.config.json: "tagline" must be at most 80 characters` | `tagline` tiene más de 80 caracteres (no tiene mínimo obligatorio; uno vacío solo oculta el lema bajo el nombre). |
| `brand.config.json: "logo" not found: <ruta>` | `logo` no resuelve a un archivo que exista dentro de `public/` (uno vacío muestra el nombre en texto en vez de un logo). |
| `brand.config.json: "primaryColor" must be #rrggbb` | `primaryColor` (por defecto `#0f5c4d`) no es un color `#rrggbb`. |
| `brand.config.json: "primaryColor" is too light for white text` | `primaryColor` no llega a un contraste de 4,5:1 sobre blanco. |
| `brand.config.json: "accentColor" must be #rrggbb` | `accentColor` (por defecto `#b45309`) no es un color `#rrggbb`. |
| `brand.config.json: "accentColor" is too light on white` | `accentColor` no llega a un contraste de 3:1 sobre blanco. |
| `brand.config.json: "contactEmail" is not an email address` | `contactEmail` (por defecto `hello@example.com`) está puesto pero no es un correo bien formado (vacío, el pie de página no muestra ningún contacto). |

El valor por defecto de `tagline` es "Operations platform for tour
companies". `name` no tiene valor por defecto: siempre hay que fijarlo.

### Datos de la demo (`functions/demo-data/seed.json`)

Un archivo JSON fijo con un objeto `manager` (`id`, `name`, `email`) y las
listas `guides`, `tours`, `vendors` (cada elemento con `id`, `name`,
`email`) y `bookings` (cada elemento con `id`, `tourId`, `dayOffset`,
`slot`, `pax` y un `guideId` opcional). Se lee y se valida una vez cada
noche, en el reinicio nocturno (ver "¿Qué pasa con mis cambios durante la
noche?" más abajo), nunca mientras el visitante usa la app. Una fila no
válida o repetida se descarta y no se ve nunca en la demo; cada descarte
se escribe en el registro de Cloud Functions como un aviso `seed: ...`
(`buildDemoState`, `functions/src/demo-reset.js:131-161, functions/src/demo-reset.js:163-185, functions/src/demo-reset.js:187-229,252-398`):

| Aviso | Cuándo |
|---|---|
| `seed: <lista>[<n>] without id discarded` | La fila no tiene `id`, o su `id` no cumple `^[A-Za-z0-9_-]{1,100}$`. |
| `seed: <lista> <id> without email discarded` | Una fila de `guides`/`vendors` no tiene `email` (no se comprueba en `tours`/`bookings`). |
| `seed: <lista> <id> email must be @example.com` | El `email` de una fila de `guides`/`vendors` no acaba en `@example.com`. |
| `seed: tour <id> without title discarded` | Una fila de `tours` no tiene `title`. |
| `seed: booking <id> without dayOffset discarded` | Una fila de `bookings` no tiene `dayOffset`. |
| `seed: booking <id> dayOffset out of range` | `dayOffset` no es un entero entre -30 y 60. |
| `seed: booking <id> without tourId discarded` | Una fila de `bookings` no tiene `tourId`. |
| `seed: booking <id> unknown tour <tourId>` | `tourId` no nombra ningún tour conservado tras las comprobaciones de arriba. |
| `seed: booking <id> unknown slot <slot>` | `slot` no es `MAÑANA`, `T1`, `T2` ni `T3`. |
| `seed: booking <id> pax out of range` | `pax` no es un entero entre 1 y 99. |
| `seed: duplicate <lista> id <id>, kept the first` | Una fila posterior repite un `id` ya conservado; solo se usa la primera copia. |
| `seed: booking <id> unknown guide <guideId>` | El `guideId` de una reserva no nombra ningún guía conservado — la reserva se crea igual, solo que sin guía. |
| `seed: manager invalid, reset aborted` | `manager.id` no es `demo-manager`, o `manager.email` no acaba en `@example.com` — en este único caso se salta todo el reinicio nocturno y esa noche no se reconstruye nada más en la demo. |

Cada fila se comprueba entera, en el orden de arriba, antes de mirar si se
repite; una fila descartada por cualquier comprobación de arriba no se usa
para nada más — no cuenta como la primera copia de una repetida posterior,
y solo produce el aviso de la primera comprobación en la que falló.

## Idioma y tema

- *Idioma*: cada pantalla de guía/acceso tiene su propia lógica de cambio
  de idioma dentro de su propio módulo JS (`initLanguageToggle`/
  `updateUILanguage`, p. ej. `public/js/guide-dashboard.js:236-247`), y
  todas las páginas del manager comparten `public/js/manager-i18n.js` junto
  con `public/js/manager-lang-toggle.js`; `public/js/lang-toggle.js` es una
  versión reutilizable del mismo selector que esta versión no carga desde
  ninguna página. `login.html` no tiene selector de idioma propio: solo lee
  la elección guardada para poner en su idioma los dos botones de la demo y
  el formulario normal de acceso. Sin un valor guardado, o con cualquier
  valor que no sea `'es'`, el idioma es inglés (`normalizeLang`). La
  elección se guarda en `localStorage` con la clave `lang` y solo se aplica
  a la página que lo cambió hasta que otra página se carga o se recarga;
  una segunda pestaña abierta sigue mostrando su idioma anterior hasta que
  se recarga.
- *Tema*: `public/js/theme-toggle.js` (`initTheme`, `toggleTheme`) usa el
  tema oscuro por defecto; elegir el tema claro guarda `'false'` en la
  clave `darkMode` de `localStorage` (`public/js/theme-toggle.js:10-14,51,54`)
  — cualquier otro valor, incluido no tener ninguno guardado, mantiene el
  tema oscuro — con el mismo comportamiento por pestaña que la elección de
  idioma.

## Funcionar sin conexión

`public/sw.js` es el service worker de la app. Para navegar a una página,
intenta primero la red, con un plazo de 3 segundos, y solo recurre a una
copia en caché de esa misma página si la red falla o se agota el plazo; si
tampoco hay copia en caché, sirve el `login.html` guardado como página de
respaldo genérica (`fetchAndFallback`, `public/sw.js:95-100`). Para
cualquier otra cosa (scripts, estilos, imágenes) devuelve en su lugar una
respuesta `Offline` con HTTP 503 cuando fallan tanto la red como la caché.
Los archivos de la construcción con hash (`/assets/*-<hash>.*`) y las
imágenes estáticas se sirven primero desde caché, ya que su URL cambia en
cada construcción nueva (`isHashedAsset`/`isStaticImage`,
`public/sw.js:59-62`, `public/sw.js:64-66`).

## Mensajes y qué hacer con ellos

| Mensaje | Dónde | Qué significa / qué hacer |
|---|---|---|
| "Could not sign in to the demo. Try again." | `public/login.html` | El acceso de un clic a la demo ha fallado (por ejemplo, no se pudo llamar a la función). Vuelve a pulsar el botón. |
| "Incorrect email or password" / "User not found" / "Too many attempts. Try again later" | `public/login.html` | El formulario de email y contraseña ha rechazado las credenciales. Compruébalas, o espera antes de reintentar. |
| "Could not load the app configuration. Reload the page to try again." (inglés) / "No se ha podido cargar la configuración de la app. Recarga la página para intentarlo de nuevo." (español) | cualquier página, `public/js/firebase-config.js` | Ni `/__/firebase/init.json` ni el archivo de configuración local han respondido. Recarga la página. |
| "Demo accounts cannot change their password." | `forgot-password.html` | Las cuentas de la semilla (manager y guías) no pueden cambiar su contraseña en la demo; usa los botones de un clic de la página de acceso en su lugar. |
| "Loading messages…" / "No messages yet. Emails sent by the demo appear here." / "Could not load the inbox. Reload the page to try again." | `manager-inbox.html` | Los estados de carga, vacío y error de la bandeja (ver "Bandeja de la demo" arriba). |
| "Creating booking…" / "Booking created: `<tour>` on `<date>` at `<time>`." / "Could not create the booking. Try again." / "Booking limit reached (20 per hour). Try again later." | `manager.html`, "Simulate booking" | Los cuatro estados del flujo de simular reserva (ver "Calendario" arriba). |
| "Could not create a reset link. Try again." / "Invalid email" / "Demo accounts cannot change their password." | `forgot-password.html` | "Recuperar contraseña" ha fallado por un motivo distinto de una cuenta desconocida (que también muestra "Could not create a reset link. Try again.", ver "Recuperar contraseña" arriba). |
| "Role not configured" / "Sign in failed" | `public/login.html` | La cuenta con la que se ha entrado no tiene el claim `manager`/`guide`, o el formulario de email y contraseña ha fallado por un motivo no reconocido. |
| Un aviso emergente, una ventana de resultado o un mensaje de error tras asignar, desasignar, aprobar, crear, editar, desactivar, intercambiar o subir algo | pantallas del manager y del guía | La sección de cada pantalla arriba cita sus avisos, ventanas de resultado y estados de error exactos. |

## Preguntas frecuentes

#### ¿Algún botón de aquí envía un correo real?

No. Todo mensaje que la app enviaría por correo — los mensajes al cliente
antes y después del tour, recuperaciones de contraseña, invitaciones de
guías, avisos de facturas, alertas de disponibilidad y de segundo turno —
se escribe en la Bandeja de la demo en su lugar
(`functions/src/demo-mail.js`); ver "Asuntos de los correos" arriba para
el texto exacto de cada uno y cuándo se escribe.

#### ¿Qué pasa con mis cambios durante la noche?

Una vez al día (03:00 Europe/Madrid) el reinicio nocturno reconstruye la
demo (`resetDemo`, `functions/src/demo-reset.js`). Primero pide al Apps
Script Web App que reconstruya el calendario de la demo, y que lo cree de
nuevo si alguien lo ha borrado; si esa llamada
falla, no pasa nada más y esa noche no se toca Firestore
(`applyDemoState`, `functions/src/demo-reset.js:422-532`). Si sale bien:
borra todas las colecciones de la demo — guías, proveedores, tours,
turnos, ofertas de intercambio y cualquier cosa que haya dejado un
visitante, incluidas las reservas simuladas — y las vuelve a escribir
desde `functions/demo-data/seed.json` (`EXTRA_DEMO_COLLECTIONS`,
`functions/src/demo-reset.js:26-30,457-464`); vuelve a crear las cuentas
del manager y de los guías de la demo con sus claims, y, solo cuando está
corriendo en el proyecto de Firebase preparado para esta demo pública,
borra también cualquier otra cuenta de Firebase Auth, dejando todas las
cuentas intactas en cualquier otro proyecto
(`functions/src/demo-reset.js:500-518`); vacía la Bandeja de la demo y la
vuelve a llenar, pero solo con los mensajes al cliente de las reservas
desde dentro de dos días en adelante — no con todos los mensajes de "ese
día" (`FUTURE_EMAIL_OFFSET_DAYS`,
`functions/src/demo-reset.js:17,520-531`). Si dos reinicios se cruzaran,
el segundo escribe "reset already running" en el registro y termina sin
escribir nada (`functions/src/demo-reset.js:557-573`).

#### ¿Por qué no puedo cambiar la contraseña de las cuentas de la demo?

Las comparte cada visitante y se reinician cada noche; ver "Demo accounts
cannot change their password." arriba.

#### ¿Puedo usar "Simulate booking" como guía?

No, el botón y la función que hay detrás son solo del manager; una cuenta
de guía nunca lo ve (`public/js/demo-simulate.js:40-44`).

#### ¿Por qué "Simulate booking" a veces se niega a crear una reserva?

Todo el sitio comparte un límite de 20 reservas simuladas por hora móvil;
pasado ese límite, todos los managers ven "Booking limit reached (20 per
hour). Try again later." hasta que la ventana se libera.

#### Cambié el idioma o el tema en una pestaña y otra pestaña sigue mostrando el anterior, ¿es un fallo?

No: la elección se guarda en el navegador y solo se aplica a una pestaña
cuando esa pestaña carga o recarga una página.

#### ¿Dónde se informa de un problema con esta versión pública?

Abre una incidencia (issue) en este repositorio de GitHub.

<!-- ia_lab: ENC-20261105-03 -->
