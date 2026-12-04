const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadScript() {
  const inserted = [];
  let existing = null;
  const props = {
    getProperty: key => ({ API_KEY: 'invented-key', CALENDAR_ID: 'demo-calendar' })[key] || null,
    setProperties() {}, setProperty() {}
  };
  const context = vm.createContext({
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => props },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: text => ({ text, setMimeType() { return this; } })
    },
    Utilities: {
      formatDate: (_date, _zone, format) => format === 'Z' ? '+0200' : '2031-06-12'
    },
    Calendar: { Events: {
      insert: (event, calendarId) => { inserted.push({ event, calendarId }); return { id: event.id }; },
      get: (_calendarId, id) => existing && existing.id === id ? existing : null
    } }
  });
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../Código.js'), 'utf8'), context);
  return { context, inserted, setExisting: value => { existing = value; } };
}

test('createDemoBooking uses the demo calendar, slot, guest format and API key', () => {
  const { context, inserted } = loadScript();
  const booking = { action: 'createDemoBooking', apiKey: 'invented-key', tour: 'Mosaic Walk',
    date: '2031-06-12', time: '17:15', pax: 4, bookingId: 'abcdef0123456789abcdef0123456789' };
  const denied = JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ ...booking, apiKey: 'wrong' }) } }).text);
  expect(denied.code).toBe('UNAUTHORIZED');
  expect(inserted).toHaveLength(0);
  const result = JSON.parse(context.doPost({ postData: { contents: JSON.stringify(booking) } }).text);
  expect(result).toEqual({ success: true, eventId: booking.bookingId });
  expect(inserted).toHaveLength(1);
  const { event, calendarId } = inserted[0];
  expect(calendarId).toBe('demo-calendar');
  expect(event.summary).toBe('Mosaic Walk [4]');
  expect(event.description).toContain('4 adults\nDemo Guest\nguest@example.com');
  expect(event.start).toEqual({ dateTime: '2031-06-12T17:15:00+02:00', timeZone: 'Europe/Madrid' });
  expect(event.end).toEqual({ dateTime: '2031-06-12T18:15:00+02:00', timeZone: 'Europe/Madrid' });
});

test('resetDemoCalendar forwards attendees per event and returns createdIds in the same order as the events', () => {
  const { context } = loadScript();
  const removed = [];
  const insertedEvents = [];
  let nextId = 0;
  context.Calendar.Events.list = () => ({ items: [{ id: 'old-event', status: 'confirmed' }], nextPageToken: null });
  context.Calendar.Events.remove = (calendarId, id) => { removed.push({ calendarId, id }); };
  context.Calendar.Events.insert = (event) => { insertedEvents.push(event); nextId += 1; return { id: `evt-${nextId}` }; };
  const events = [
    {
      title: 'Tapas Walk [2]', start: '2031-06-12T17:15:00+02:00', end: '2031-06-12T18:15:00+02:00',
      description: 'one', attendees: [{ email: 'demo-guide-1@example.com', displayName: 'Guide One' }]
    },
    {
      title: 'Market Tour [3]', start: '2031-06-13T12:00:00+02:00', end: '2031-06-13T13:00:00+02:00',
      description: 'two', attendees: []
    }
  ];
  const response = JSON.parse(context.resetDemoCalendar({ apiKey: 'invented-key', events: JSON.stringify(events) }).text);
  expect(response).toMatchObject({ success: true, deletedCount: 1, createdCount: 2, createdIds: ['evt-1', 'evt-2'] });
  expect(removed).toEqual([{ calendarId: 'demo-calendar', id: 'old-event' }]);
  expect(insertedEvents[0].attendees).toEqual([{ email: 'demo-guide-1@example.com', displayName: 'Guide One' }]);
  expect(insertedEvents[1].attendees).toBeUndefined();
});

test('createDemoBooking accepts a retry for an existing event ID', () => {
  const { context, inserted, setExisting } = loadScript();
  const id = 'abcdef0123456789abcdef0123456789';
  context.Calendar.Events.insert = () => { throw new Error('already exists'); };
  setExisting({ id });
  const response = JSON.parse(context.createDemoBooking({ apiKey: 'invented-key', tour: 'Mosaic Walk',
    date: '2031-06-12', time: '12:00', pax: 2, bookingId: id }).text);
  expect(response).toEqual({ success: true, eventId: id });
  expect(inserted).toHaveLength(0);
});
