const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../Código.js'), 'utf8');
const event = { title: 'Test tour [2]', start: '2026-12-26T17:15:00+01:00', end: '2026-12-26T18:15:00+01:00' };

// The calendars that exist, each with its events, and the ID the script has saved.
function loadAppsScript({ calendars, savedId, listError }) {
  const props = { API_KEY: 'test-key', CALENDAR_ID: savedId };
  const find = (id) => {
    if (listError) throw new Error(listError);
    if (!calendars[id]) {
      throw new Error('GoogleJsonResponseException: API call to calendar.events.list failed with error: Not Found');
    }
    return calendars[id];
  };
  const context = {
    Logger: { log: vi.fn() },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (name) => props[name] || null,
      setProperty: (name, value) => { props[name] = value; }
    }) },
    Calendar: {
      Calendars: { insert: vi.fn(() => { calendars['new-calendar'] = []; return { id: 'new-calendar' }; }) },
      Events: {
        list: (id) => ({ items: find(id).slice() }),
        insert: (body, id) => {
          const created = { ...body, id: `event-${find(id).length + 1}` };
          calendars[id].push(created);
          return created;
        },
        remove: (id, eventId) => { calendars[id] = find(id).filter((item) => item.id !== eventId); }
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.buildResponse = (data) => data;
  return { context, props, reset: (events = [event]) => context.resetDemoCalendar({ apiKey: 'test-key', events }) };
}

describe('resetDemoCalendar when the demo calendar was deleted', () => {
  it('creates a new calendar, saves its ID and fills it', () => {
    const calendars = {};
    const { context, props, reset } = loadAppsScript({ calendars, savedId: 'deleted-calendar' });

    expect(reset()).toMatchObject({ success: true, createdCount: 1, deletedCount: 0 });

    expect(context.Calendar.Calendars.insert).toHaveBeenCalledWith({ summary: 'Demo tours', timeZone: 'Europe/Madrid' });
    expect(props.CALENDAR_ID).toBe('new-calendar');
    expect(calendars['new-calendar'].map((item) => item.summary)).toEqual(['Test tour [2]']);

    // The next night uses the calendar that it already created.
    expect(reset()).toMatchObject({ success: true, createdCount: 1, deletedCount: 1 });
    expect(context.Calendar.Calendars.insert).toHaveBeenCalledTimes(1);
  });

  it('keeps the calendar when it exists', () => {
    const { context, props, reset } = loadAppsScript({ calendars: { 'demo-calendar': [] }, savedId: 'demo-calendar' });

    expect(reset()).toMatchObject({ success: true });

    expect(context.Calendar.Calendars.insert).not.toHaveBeenCalled();
    expect(props.CALENDAR_ID).toBe('demo-calendar');
  });

  it.each(['Empty response', 'Rate Limit Exceeded', 'Forbidden'])('does not create a calendar after another error: %s', (listError) => {
    const { context, props, reset } = loadAppsScript({ calendars: { 'demo-calendar': [] }, savedId: 'demo-calendar', listError });

    expect(reset()).toMatchObject({ error: true });

    expect(context.Calendar.Calendars.insert).not.toHaveBeenCalled();
    expect(props.CALENDAR_ID).toBe('demo-calendar');
  });

  it('does not create a calendar when the key or the events are wrong', () => {
    const { context, reset } = loadAppsScript({ calendars: {}, savedId: 'deleted-calendar' });

    expect(context.resetDemoCalendar({ apiKey: 'wrong', events: [event] })).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(reset([{ title: 'No dates' }])).toMatchObject({ error: true });

    expect(context.Calendar.Calendars.insert).not.toHaveBeenCalled();
  });
});
