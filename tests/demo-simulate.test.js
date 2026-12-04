/** @jest-environment jsdom */
const { loadRealModule } = require('./helpers/load-real-module');
const { renderSimulateStatus } = loadRealModule('public/js/demo-simulate.js');

test.each([
  ['en', 'loading', 'Creating booking…'],
  ['en', 'error', 'Could not create the booking. Try again.'],
  ['en', 'limit', 'Booking limit reached (20 per hour). Try again later.'],
  ['en', 'ready', 'Booking created: Mosaic Walk on 2032-01-02 at 12:00.'],
  ['es', 'loading', 'Creando reserva…'],
  ['es', 'error', 'No se ha podido crear la reserva. Inténtalo de nuevo.'],
  ['es', 'limit', 'Límite de reservas alcanzado (20 por hora). Inténtalo más tarde.'],
  ['es', 'ready', 'Reserva creada: Mosaic Walk el 2032-01-02 a las 12:00.']
])('%s %s state', (lang, state, expected) => {
  document.body.innerHTML = '<button id="simulate-booking"></button><p id="simulate-status"></p>';
  const button = document.getElementById('simulate-booking');
  const status = document.getElementById('simulate-status');
  renderSimulateStatus(status, state, { tour: 'Mosaic Walk', date: '2032-01-02', time: '12:00', pax: 4 }, lang);
  expect(status.textContent).toBe(expected);
  expect(button.disabled).toBe(state === 'loading');
});
