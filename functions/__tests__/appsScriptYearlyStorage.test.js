const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../Código.js'), 'utf8');
const row = (date, amount) => ['t', date, 'T1', 'Test Guide', '2', 'Test Bar', String(amount), '', ''];

// Simulated Drive folders and spreadsheets. Spreadsheets are files with tabs.
function loadAppsScript({ tabs = {}, today = '2027-01-10T12:00:00Z', props: extraProps = {} } = {}) {
  const props = {
    API_KEY: 'test-key', ROOT_FOLDER_ID: 'tickets', INVOICES_FOLDER_ID: 'invoices', VENDORS_SHEET_ID: 'original', ...extraProps
  };
  const files = [];
  const sheets = { original: structuredClone(tabs) };
  const trashed = new Set();
  const sheetsRead = [];
  let nextId = 1;
  const addFile = ({ name, mimeType, parents }) => {
    const file = { id: `file-${nextId++}`, name, mimeType, parent: (parents || [])[0] };
    files.push(file);
    return file;
  };
  const tabOf = (range) => range.match(/^'(.+)'!/)[1];

  const context = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [today])); }
    },
    Logger: { log: vi.fn() },
    LockService: { getScriptLock: () => ({ waitLock: vi.fn(), releaseLock: vi.fn() }) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (name) => props[name] || null,
      getProperties: () => ({ ...props }),
      setProperty: (name, value) => { props[name] = value; },
      setProperties: (values) => { Object.assign(props, values); },
      deleteProperty: (name) => { delete props[name]; }
    }) },
    Utilities: {
      formatDate: (date) => date.toISOString().slice(0, 10),
      base64Decode: () => [1],
      newBlob: (_bytes, _type, name) => ({ name })
    },
    Calendar: { Calendars: { insert: () => ({ id: 'calendar' }) } },
    Drive: {
      Files: {
        list: ({ q }) => {
          const [, parent, name] = q.match(/'([^']+)' in parents and name = '([^']+)'/);
          return { files: files.filter((file) => file.parent === parent && file.name === name) };
        },
        create: addFile,
        get: (id) => ({ id, trashed: trashed.has(id) })
      },
      Permissions: { create: vi.fn() }
    },
    Sheets: { Spreadsheets: {
      create: ({ properties }) => {
        const spreadsheetId = `sheet-${nextId++}`;
        sheets[spreadsheetId] = { 'Sheet1': [] };
        files.push({ id: spreadsheetId, name: properties.title });
        return { spreadsheetId };
      },
      get: (id) => ({ sheets: Object.keys(sheets[id]).map((title) => ({ properties: { title } })) }),
      batchUpdate: ({ requests }, id) => {
        requests.forEach(({ addSheet }) => { sheets[id][addSheet.properties.title] = []; });
      },
      Values: {
        append: ({ values }, id, range) => { sheets[id][tabOf(range)].push(...values); },
        batchGet: (id, { ranges }) => {
          sheetsRead.push(id);
          return { valueRanges: ranges.map((range) => ({ values: sheets[id][tabOf(range)] })) };
        }
      }
    } }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.checkRateLimit_ = () => true;
  context.buildResponse = (data) => data;

  const post = (body) => context.doPost({ postData: { contents: JSON.stringify({ apiKey: 'test-key', ...body }) } });
  const pathOf = (file) => {
    const parent = files.find((item) => item.id === file.parent);
    return `${parent ? pathOf(parent) : file.parent}/${file.name}`;
  };
  return {
    context, props, sheets, trashed, sheetsRead,
    addFolder: (parent, name) => addFile({ name, parents: [parent] }).id,
    paths: () => files.filter((file) => file.parent).map(pathOf),
    uploadTicket: (monthFolder) => post({
      endpoint: 'uploadSingleVendorTicket', shiftId: '2027-01-05_T1', monthFolder,
      vendorData: JSON.stringify({ vendorId: 'v1', vendorName: 'Test Bar', importe: 10, ticketBase64: 'data:image/jpeg;base64,AAAA' })
    }),
    writeCost: (fecha, importe) => post({
      endpoint: 'writeVendorCostsToSheet', fecha, slot: 'T1', guideName: 'Test Guide', numPax: 2,
      vendorsData: JSON.stringify([{ vendorName: 'Test Bar', importe }])
    }),
    readCosts: (startDate, endDate) => context.getVendorCosts({ parameter: { apiKey: 'test-key', startDate, endDate } })
      .costs.map((cost) => cost.importe)
  };
}

describe('Drive month folders grouped by year', () => {
  it('stores a ticket in year / month / shift, and the next one in the same folder', () => {
    const { uploadTicket, paths } = loadAppsScript();
    expect(uploadTicket('Tickets-ENE_27')).toMatchObject({ success: true });
    expect(uploadTicket('Tickets-ENE_27')).toMatchObject({ success: true });

    const folders = paths().filter((item) => !/\.\w+$/.test(item));
    expect(folders).toEqual(['tickets/2027', 'tickets/2027/Tickets-ENE_27', 'tickets/2027/Tickets-ENE_27/2027-01-05_T1']);
  });

  it('stores guide invoices in year / month, for both folder name formats', () => {
    const { context, paths } = loadAppsScript();
    const byNumber = context.getOrCreateInvoicesMonthFolder('2027-01');
    const byLetters = context.getOrCreateMonthFolder('invoices', '2027-02');

    expect(paths()).toEqual(['invoices/2027', 'invoices/2027/2027-01', 'invoices/2027/FEB_27']);
    expect(context.getOrCreateInvoicesMonthFolder('2027-01')).toBe(byNumber);
    expect(context.getOrCreateMonthFolder('invoices', '2027-02')).toBe(byLetters);
  });

  it('keeps using a month folder that already exists outside a year', () => {
    const { context, addFolder, paths } = loadAppsScript();
    const loose = addFolder('invoices', '2026-12');

    expect(context.getOrCreateInvoicesMonthFolder('2026-12')).toBe(loose);
    expect(paths()).toEqual(['invoices/2026-12']);
  });

  it('does not lose the file when the month folder name has no recognisable year', () => {
    const { context, paths } = loadAppsScript();
    context.getOrCreateInvoicesMonthFolder('enero');
    expect(paths()).toEqual(['invoices/enero']);
  });
});

describe('One vendor costs spreadsheet per year', () => {
  const tabs = { '2026-12': [['header'], row('2026-12-20', 10)], '2027-01': [['header'], row('2027-01-02', 15)] };

  it('keeps 2026 in the original spreadsheet and creates one file for 2027', () => {
    const { writeCost, sheets, props } = loadAppsScript({ tabs: {} });
    expect(writeCost('2026-12-30', 5)).toEqual({ success: true, rowsWritten: 1 });
    expect(writeCost('2027-01-05', 20)).toEqual({ success: true, rowsWritten: 1 });
    expect(writeCost('2027-02-05', 30)).toEqual({ success: true, rowsWritten: 1 });

    expect(Object.keys(sheets.original)).toEqual(['2026-12']);
    expect(Object.keys(sheets)).toHaveLength(2);
    expect(Object.keys(sheets[props.VENDORS_SHEET_ID_2027])).toEqual(['Sheet1', '2027-01', '2027-02']);
  });

  it('reads costs across years, including 2027 rows written before the split', () => {
    const { writeCost, readCosts } = loadAppsScript({ tabs });
    writeCost('2027-01-05', 20);

    expect(readCosts('2026-12-01', '2027-01-31')).toEqual([10, 15, 20]);
    expect(readCosts('2027-01-01', '2027-01-31')).toEqual([15, 20]);
    expect(readCosts()).toEqual([10, 15, 20]);
  });

  it('does not open the files of years outside the period', () => {
    const { sheets, sheetsRead, readCosts } = loadAppsScript({
      tabs, today: '2028-03-01T12:00:00Z', props: { VENDORS_SHEET_ID_2027: 'y2027', VENDORS_SHEET_ID_2028: 'y2028' }
    });
    sheets.y2027 = { '2027-05': [['header'], row('2027-05-01', 40)] };
    sheets.y2028 = { '2028-02': [['header'], row('2028-02-01', 50)] };

    expect(readCosts('2028-01-01', '2028-12-31')).toEqual([50]);
    expect(sheetsRead).toEqual(['original', 'y2028']);
    sheetsRead.length = 0;
    expect(readCosts('2027-01-01', '2027-12-31')).toEqual([15, 40]);
    expect(sheetsRead).toEqual(['original', 'y2027']);
  });

  it('creates a single file when another execution created it while waiting for the lock', () => {
    const { context, props, sheets, writeCost } = loadAppsScript();
    sheets.other = {};
    context.LockService.getScriptLock = () => ({
      waitLock: () => { props.VENDORS_SHEET_ID_2027 = 'other'; }, releaseLock: vi.fn()
    });

    expect(writeCost('2027-01-05', 20)).toMatchObject({ success: true });
    expect(Object.keys(sheets)).toEqual(['original', 'other']);
    expect(Object.keys(sheets.other)).toEqual(['2027-01']);
  });

  it.each(['', '2027-13-01', '2027-02-31', '2031-01-05'])('rejects the date "%s" without creating a file', (date) => {
    const { writeCost, sheets } = loadAppsScript();
    expect(writeCost(date, 20)).toMatchObject({ error: true, code: 'SHEET_WRITE_FAILED' });
    expect(Object.keys(sheets)).toEqual(['original']);
  });

  it.each([['original', '2026-12-31'], ['y2027', '2027-01-05']])('fails instead of writing to %s when it is in the trash', (id, date) => {
    const { writeCost, sheets, trashed } = loadAppsScript({ props: { VENDORS_SHEET_ID_2027: 'y2027' } });
    sheets.y2027 = {};
    trashed.add(id);
    expect(writeCost(date, 20)).toMatchObject({ error: true, code: 'SHEET_WRITE_FAILED' });
    expect(sheets[id]).toEqual({});
  });

  it('includes the file of a year when the period covers only part of it', () => {
    const { sheets, readCosts } = loadAppsScript({ props: { VENDORS_SHEET_ID_2027: 'y2027' } });
    sheets.y2027 = { '2027-05': [['header'], row('2027-05-01', 40)] };
    expect(readCosts('2027-03-01', '2027-06-30')).toEqual([40]);
  });

  it('forgets the year files when setupDemo starts a new demo', () => {
    const { context, props } = loadAppsScript({ props: { VENDORS_SHEET_ID_2027: 'old' } });
    context.setupDemo();
    expect(props.VENDORS_SHEET_ID_2027).toBeUndefined();
    expect(props.VENDORS_SHEET_ID).not.toBe('original');
  });
});
