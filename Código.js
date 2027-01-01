// Last updated: 2026-03-03T00:00:00

// ============================================
// RATE LIMITING
// Protección anti-abuso: máx 60 llamadas/minuto
// Usa ScriptProperties para persistir entre ejecuciones
// ============================================
function checkRateLimit_() {
  try {
    var props = PropertiesService.getScriptProperties();
    var now = Date.now();
    var windowMs = 60 * 1000; // 1 minuto
    var maxCalls = 60;        // máx 60 llamadas por minuto

    var countStr     = props.getProperty('RL_COUNT')        || '0';
    var windowStart  = parseInt(props.getProperty('RL_WINDOW_START') || '0');

    if (now - windowStart > windowMs) {
      // Nueva ventana: resetear contador
      props.setProperties({ RL_COUNT: '1', RL_WINDOW_START: String(now) });
      return true;
    }

    var count = parseInt(countStr) + 1;
    if (count > maxCalls) {
      Logger.log('RATE LIMIT EXCEEDED: ' + count + ' calls in window');
      return false;
    }

    props.setProperty('RL_COUNT', String(count));
    return true;
  } catch (e) {
    // Si falla el rate limiting por cualquier razón, no bloqueamos la request
    Logger.log('Rate limit check error (non-blocking): ' + e.toString());
    return true;
  }
}

const SLOT_TIMES = {
  'MAÑANA': '12:00',
  'T1': '17:15',
  'T2': '18:15',
  'T3': '19:15'
};

// Retry wrapper for transient Calendar API failures (e.g. "Empty response")
function calendarEventsListWithRetry(calendarId, params, maxAttempts) {
  var attempts = maxAttempts || 3;
  var lastError = null;

  for (var i = 0; i < attempts; i++) {
    try {
      return calendarListEvents_(params);
    } catch (e) {
      lastError = e;
      var message = String(e || '');
      Logger.log('Calendar list failed (attempt ' + (i + 1) + '): ' + message);
      if (message.indexOf('Empty response') === -1 && message.indexOf('Service invoked too many times') === -1) {
        throw e;
      }
      Utilities.sleep(500 * (i + 1));
    }
  }

  throw lastError;
}

// IDs de recursos creados por setupDemo; la clave se configura en Script Properties.
function demoId_(name) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(name);
  if (!id) throw new Error('Missing demo resource: ' + name + '. Run setupDemo first.');
  return id;
}

function setupDemo() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_KEY')) {
    throw new Error('Set API_KEY in Script Properties before setupDemo.');
  }
  var calendarId = createDemoCalendar_();
  var rootId = Drive.Files.create({ name: 'Demo tours', mimeType: 'application/vnd.google-apps.folder' }).id;
  var invoicesId = Drive.Files.create({ name: 'Facturas', mimeType: 'application/vnd.google-apps.folder', parents: [rootId] }).id;
  var vendorsId = Sheets.Spreadsheets.create({ properties: { title: 'Proveedores demo' } }).spreadsheetId;
  Object.keys(props.getProperties()).forEach(function (name) {
    if (/^VENDORS_SHEET_ID_\d{4}$/.test(name)) props.deleteProperty(name);
  });
  props.setProperties({ CALENDAR_ID: calendarId, ROOT_FOLDER_ID: rootId, INVOICES_FOLDER_ID: invoicesId, VENDORS_SHEET_ID: vendorsId });
  return { calendarId: calendarId, rootFolderId: rootId, invoicesFolderId: invoicesId, vendorsSheetId: vendorsId };
}

function createDemoCalendar_() {
  return Calendar.Calendars.insert({ summary: 'Demo tours', timeZone: 'Europe/Madrid' }).id;
}

// The demo calendar can be deleted by hand in Google Calendar. The nightly reset
// then creates it again: its events are invented and the reset puts them back.
function existingDemoCalendarId_() {
  var id = demoId_('CALENDAR_ID');
  try {
    Calendar.Events.list(id, { maxResults: 1 });
    return id;
  } catch (error) {
    if (String(error).indexOf('Not Found') === -1) throw error;
  }
  id = createDemoCalendar_();
  PropertiesService.getScriptProperties().setProperty('CALENDAR_ID', id);
  Logger.log('Demo calendar not found: created a new one');
  return id;
}

function resetDemoCalendar(params) {
  try {
    params = params || {};
    var key = String(params.apiKey || '').trim();
    var stored = String(PropertiesService.getScriptProperties().getProperty('API_KEY') || '').trim();
    if (!key || key !== stored) {
      return buildResponse({ error: true, code: 'UNAUTHORIZED', message: 'Invalid API key' });
    }
    var input = typeof params.events === 'string' ? JSON.parse(params.events) : params.events;
    if (!Array.isArray(input)) {
      return buildResponse({ error: true, code: 'INVALID_REQUEST', message: 'events must be an array' });
    }
    var replacement = input.map(function (item) {
      var title = item && (item.title || item.summary);
      var start = item && (item.start || item.inicio);
      var end = item && (item.end || item.fin);
      var description = item && (item.description || item.descripcion || '');
      var attendees = item && Array.isArray(item.attendees) ? item.attendees
        .filter(function (a) { return a && a.email; })
        .map(function (a) { return { email: String(a.email), displayName: a.displayName ? String(a.displayName) : undefined }; }) : [];
      start = typeof start === 'object' && start ? start.dateTime : start;
      end = typeof end === 'object' && end ? end.dateTime : end;
      if (!title || !start || !end || isNaN(Date.parse(start)) || isNaN(Date.parse(end)) || Date.parse(start) >= Date.parse(end)) {
        throw new Error('Each event needs a title, valid start and end');
      }
      var built = {
        summary: String(title),
        description: String(description),
        start: { dateTime: String(start), timeZone: 'Europe/Madrid' },
        end: { dateTime: String(end), timeZone: 'Europe/Madrid' }
      };
      if (attendees.length) built.attendees = attendees;
      return built;
    });
    var calendarId = existingDemoCalendarId_();
    var previous = [];
    var pageToken;
    do {
      var page = Calendar.Events.list(calendarId, { maxResults: 2500, pageToken: pageToken });
      previous = previous.concat(page.items || []);
      pageToken = page.nextPageToken;
    } while (pageToken);
    var created = [];
    try {
      replacement.forEach(function (event) {
        created.push(Calendar.Events.insert(event, calendarId, { sendUpdates: 'none' }).id);
      });
    } catch (insertError) {
      created.forEach(function (id) {
        try { Calendar.Events.remove(calendarId, id, { sendUpdates: 'none' }); } catch (rollbackError) { Logger.log(rollbackError); }
      });
      throw insertError;
    }
    var deletedCount = 0;
    previous.forEach(function (event) {
      if (event.status === 'cancelled') return;
      Calendar.Events.remove(calendarId, event.id, { sendUpdates: 'none' });
      deletedCount++;
    });
    return buildResponse({ success: true, deletedCount: deletedCount, createdCount: created.length, createdIds: created });
  } catch (error) {
    return buildResponse({ error: true, message: error.toString() });
  }
}

function createDemoBooking(params) {
  try {
    params = params || {};
    var key = String(params.apiKey || '').trim();
    var stored = String(PropertiesService.getScriptProperties().getProperty('API_KEY') || '').trim();
    if (!key || key !== stored) {
      return buildResponse({ error: true, code: 'UNAUTHORIZED', message: 'Invalid API key' });
    }
    var tour = String(params.tour || '').trim();
    var date = String(params.date || '');
    var time = String(params.time || '');
    var pax = Number(params.pax);
    var bookingId = String(params.bookingId || '');
    if (!tour || tour.length > 120 || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Object.keys(SLOT_TIMES).every(function (slot) { return SLOT_TIMES[slot] !== time; }) ||
        !Number.isInteger(pax) || pax < 2 || pax > 12 || !/^[0-9a-f]{32}$/.test(bookingId)) {
      return buildResponse({ error: true, code: 'INVALID_REQUEST', message: 'Invalid demo booking' });
    }
    var noon = new Date(date + 'T12:00:00Z');
    if (isNaN(noon.getTime()) || Utilities.formatDate(noon, 'Europe/Madrid', 'yyyy-MM-dd') !== date) {
      return buildResponse({ error: true, code: 'INVALID_REQUEST', message: 'Invalid date' });
    }
    var offset = Utilities.formatDate(noon, 'Europe/Madrid', 'Z');
    offset = offset.slice(0, 3) + ':' + offset.slice(3);
    var endHour = String(Number(time.slice(0, 2)) + 1).padStart(2, '0');
    var event = {
      id: bookingId,
      summary: tour + ' [' + pax + ']',
      description: '10000000000000\n' + pax + ' adults\nDemo Guest\nguest@example.com\nBooking: ' + bookingId,
      start: { dateTime: date + 'T' + time + ':00' + offset, timeZone: 'Europe/Madrid' },
      end: { dateTime: date + 'T' + endHour + time.slice(2) + ':00' + offset, timeZone: 'Europe/Madrid' }
    };
    var calendarId = demoId_('CALENDAR_ID');
    try {
      var created = Calendar.Events.insert(event, calendarId, { sendUpdates: 'none' });
      return buildResponse({ success: true, eventId: created.id || bookingId });
    } catch (insertError) {
      // A retry with the same booking ID must not create another calendar event.
      var existing = Calendar.Events.get(calendarId, bookingId);
      if (existing && existing.id === bookingId) return buildResponse({ success: true, eventId: bookingId });
      throw insertError;
    }
  } catch (error) {
    return buildResponse({ error: true, message: error.toString() });
  }
}

function calendarListEvents_(params) {
  return Calendar.Events.list(demoId_('CALENDAR_ID'), params);
}

function calendarGetEvent_(eventId) {
  return Calendar.Events.get(demoId_('CALENDAR_ID'), eventId);
}

function calendarPatchEvent_(eventId, body) {
  return Calendar.Events.patch(body, demoId_('CALENDAR_ID'), eventId, { sendUpdates: 'none' });
}

function driveFindFolder_(parentId, name) {
  var safeName = String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  var query = "mimeType = 'application/vnd.google-apps.folder' and trashed = false and '" + parentId + "' in parents and name = '" + safeName + "'";
  var files = [];
  var pageToken;
  do {
    var result = Drive.Files.list({ q: query, fields: 'nextPageToken,files(id,name)', pageSize: 1000, pageToken: pageToken });
    files = files.concat(result.files || []);
    pageToken = result.nextPageToken;
  } while (pageToken);
  return files;
}

function driveCreateFolder_(parentId, name) {
  return Drive.Files.create({ name: String(name), mimeType: 'application/vnd.google-apps.folder', parents: [parentId] });
}

function driveUploadFile_(parentId, fileName, mimeType, blobBytes) {
  var blob = Utilities.newBlob(blobBytes, mimeType, fileName);
  return Drive.Files.create({ name: fileName, mimeType: mimeType, parents: [parentId] }, blob);
}

function driveGetWebViewLink_(fileId) {
  var file = Drive.Files.get(fileId, { fields: 'id,webViewLink' });
  return file.webViewLink || 'https://drive.google.com/file/d/' + file.id + '/view';
}

function driveIsInFolder_(fileId, folderId) {
  var parents = Drive.Files.get(fileId, { fields: 'parents' }).parents || [];
  return parents.some(function (parentId) {
    return parentId === folderId || driveIsInFolder_(parentId, folderId);
  });
}

function driveTrashFile_(fileId) {
  Drive.Files.update({ trashed: true }, fileId);
}

function sheetsGetSheetTitles_(spreadsheetId) {
  var result = Sheets.Spreadsheets.get(spreadsheetId, { fields: 'sheets.properties.title' });
  return (result.sheets || []).map(function (sheet) { return sheet.properties.title; });
}

function sheetsAddSheet_(spreadsheetId, title) {
  return Sheets.Spreadsheets.batchUpdate({ requests: [{ addSheet: { properties: { title: title } } }] }, spreadsheetId);
}

function sheetText_(value) {
  return "'" + String(value == null ? '' : value);
}

function sheetNumberOrText_(value) {
  if (value === '') return 0;
  var normalized = String(value).replace(',', '.');
  return /^-?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : value;
}

function sheetsAppendRows_(spreadsheetId, sheetTitle, rows) {
  var values = rows.map(function (row) { return row.map(sheetText_); });
  return Sheets.Spreadsheets.Values.append({ values: values }, spreadsheetId, "'" + sheetTitle.replace(/'/g, "''") + "'!A:I", { valueInputOption: 'USER_ENTERED' });
}

function sheetsBatchGet_(spreadsheetId, ranges) {
  return Sheets.Spreadsheets.Values.batchGet(spreadsheetId, { ranges: ranges, valueRenderOption: 'FORMATTED_VALUE' });
}

// Sheets serial date epoch = 1899-12-30; Unix epoch = serial 25569.
function normalizeSheetDateToISO_(value) {
  if (value === null || value === undefined || value === '') return '';

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      return Utilities.formatDate(parsed, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    }
    return '';
  }

  if (typeof value === 'number' && isFinite(value)) {
    const ms = Math.round((value - 25569) * 86400000);
    return Utilities.formatDate(new Date(ms), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }

  if (value instanceof Date) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }

  return '';
}

function doGet(e) {
  try {
  Logger.log('=== doGet triggered ===');
  Logger.log('Parameters: ' + JSON.stringify(e.parameter));

  if (!checkRateLimit_()) {
    return buildResponse({ error: true, code: 'RATE_LIMITED', message: 'Too many requests. Please try again in a minute.' });
  }

  const endpoint = e.parameter.endpoint;

  if (endpoint === 'addGuideToEvent') {
    return addGuideToEvent(e);
  }

  if (endpoint === 'removeGuideFromEvent') {
    return removeGuideFromEvent(e);
  }

  if (endpoint === 'getEventDetails') {
    return getEventDetails(e);
  }

  if (endpoint === 'getAssignedTours') {
    return getAssignedTours(e);
  }

  if (endpoint === 'getUnassignedTours') {
    return getUnassignedTours(e);
  }

  if (endpoint === 'getGuideAssignmentCount') {
    return getGuideAssignmentCount(e);
  }

  if (endpoint === 'getVendorCosts') {
    return getVendorCosts(e);
  }

  if (endpoint === 'uploadInvoice') {
    return handleUploadInvoice(e.parameter);
  }

  if (endpoint === 'checkEventsStatus') { // NEW: Sync Cancellations
    return checkEventsStatus(e.parameter);
  }

  if (endpoint === 'resetDemoCalendar') {
    return resetDemoCalendar(e.parameter);
  }

  return validateTour(e);
  } catch (error) {
    return buildResponse({ error: true, message: error.toString() });
  }
}

function doPost(e) {
  try {
    Logger.log('=== doPost triggered ===');

    if (!checkRateLimit_()) {
      return buildResponse({ error: true, code: 'RATE_LIMITED', message: 'Too many requests. Please try again in a minute.' });
    }

    const data = JSON.parse(e.postData.contents);
    Logger.log(
      'Parsed data - action: ' +
      (data.action || 'none') +
      ', endpoint: ' +
      (data.endpoint || 'none')
    );

    // ============================================
    // VENDOR COSTS ENDPOINTS (OPTIMIZED)
    // ============================================
    if (data.endpoint === 'uploadSingleVendorTicket') {
      return handleUploadSingleVendorTicket(data);
    }

    if (data.endpoint === 'writeVendorCostsToSheet') {
      return handleWriteVendorCostsToSheet(data);
    }

    // Legacy endpoint (mantener por compatibilidad)
    if (data.endpoint === 'uploadVendorTickets') {
      return handleUploadVendorTickets(data);
    }

    // ============================================
    // INVOICES ENDPOINTS
    // ============================================
    if (data.action === 'uploadGuideInvoice') {
      return handleUploadGuideInvoice(data);
    }

    if (data.action === 'deleteGuideInvoice') {
      return handleDeleteGuideInvoice(data);
    }

    if (data.action === 'downloadGuideInvoice') {
      return handleDownloadGuideInvoice(data);
    }

    if (data.action === 'uploadInvoice') {
      return handleUploadInvoice(data);
    }

    // ============================================
    // SYNC CANCELLATIONS ENDPOINT
    // ============================================
    if (data.endpoint === 'checkEventsStatus') {
      return checkEventsStatus(data);
    }

    if (data.action === 'resetDemoCalendar' || data.endpoint === 'resetDemoCalendar') {
      return resetDemoCalendar(data);
    }

    if (data.action === 'createDemoBooking') {
      return createDemoBooking(data);
    }

    return buildResponse({
      error: true,
      message:
        'Unknown endpoint/action: ' + (data.endpoint || data.action)
    });
  } catch (error) {
    Logger.log('doPost ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString()
    });
  }
}

// ============================================
// NUEVO: UPLOAD SINGLE VENDOR TICKET (PARALELO)
// ============================================
function handleUploadSingleVendorTicket(params) {
  try {
    Logger.log('=== uploadSingleVendorTicket Request ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    Logger.log('Parsing vendorData...');
    const vendorData = JSON.parse(params.vendorData);

    Logger.log('Vendor: ' + vendorData.vendorName);
    Logger.log('Month folder: ' + params.monthFolder);

    if (!vendorData.ticketBase64) {
      Logger.log('ERROR: No ticket provided');
      return buildResponse({
        error: true,
        code: 'MISSING_TICKET',
        message: 'No ticket image provided'
      });
    }

    const folderId = getOrCreateShiftFolder(
      params.shiftId,
      params.monthFolder
    );
    Logger.log('Folder ID: ' + folderId);

    const base64Data = vendorData.ticketBase64.split(',')[1];
    const mimeType = vendorData.ticketBase64.includes('png')
      ? 'image/png'
      : 'image/jpeg';
    const fileName = buildVendorTicketFileName_(
      vendorData.vendorName,
      params.shiftId,
      mimeType
    );
    const blobBytes = Utilities.base64Decode(base64Data);
    const uploaded = driveUploadFile_(folderId, fileName, mimeType, blobBytes);
    Logger.log('✅ Uploaded: ' + uploaded.id);

    return buildResponse({
      success: true,
      vendorId: vendorData.vendorId,
      vendorName: vendorData.vendorName,
      importe: vendorData.importe,
      driveFileId: uploaded.id,
      driveUrl: driveGetWebViewLink_(uploaded.id)
    });
  } catch (err) {
    Logger.log('ERROR uploadSingleVendorTicket: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      error: true,
      code: 'UPLOAD_FAILED',
      message: err.toString()
    });
  }
}

// ============================================
// AUXILIAR: Obtener o crear pestaña del mes (Sheets API v4)
// ============================================
function getOrCreateMonthSheetTitle_(spreadsheetId, fecha) {
  var dateStr = typeof fecha === 'string' ? fecha : Utilities.formatDate(fecha, 'Europe/Madrid', 'yyyy-MM-dd');
  var parts = dateStr.split('-');
  var sheetName = parts[0] + '-' + parts[1]; // "YYYY-MM"

  var titles = sheetsGetSheetTitles_(spreadsheetId);
  if (titles.indexOf(sheetName) === -1) {
    Logger.log('Creating new sheet: ' + sheetName);
    sheetsAddSheet_(spreadsheetId, sheetName);
    // Write headers
    sheetsAppendRows_(spreadsheetId, sheetName, [
      ['Timestamp', 'Fecha', 'Slot', 'Guía', 'Pax', 'Vendor', 'Importe', 'Ticket URL', 'Feedback']
    ]);
  }
  return sheetName;
}

// ============================================
// NUEVO: WRITE VENDOR COSTS TO SHEET (BATCH)
// ============================================
function handleWriteVendorCostsToSheet(params) {
  try {
    Logger.log('=== writeVendorCostsToSheet Request ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    const vendorsData = JSON.parse(params.vendorsData);
    const vendorsSheetId = vendorsSheetIdToWrite_(params.fecha);
    const sheetTitle = getOrCreateMonthSheetTitle_(vendorsSheetId, params.fecha);

    const rows = vendorsData.map(function (vendor, idx) {
      return [
        Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd HH:mm:ss'),
        params.fecha,
        params.slot,
        params.guideName,
        params.numPax,
        vendor.vendorName,
        vendor.importe,
        vendor.driveUrl || '',
        idx === 0 ? params.postTourFeedback || '' : ''
      ];
    });

  sheetsAppendRows_(vendorsSheetId, sheetTitle, rows);

  Logger.log('✅ Batch wrote ' + rows.length + ' rows to sheet ' + sheetTitle);

  return buildResponse({
    success: true,
    rowsWritten: rows.length
  });
} catch (err) {
    Logger.log('ERROR writeVendorCostsToSheet: ' + err.toString());
    return buildResponse({
      error: true,
      code: 'SHEET_WRITE_FAILED',
      message: err.toString()
    });
  }
}

// ============================================
// LEGACY: UPLOAD VENDOR TICKETS (MANTENER)
// ============================================
function handleUploadVendorTickets(params) {
  try {
    Logger.log('=== uploadVendorTickets Request (LEGACY) ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    Logger.log('Parsing vendorsData...');
    const vendorsData = JSON.parse(params.vendorsData);

    Logger.log('Vendors to process: ' + vendorsData.length);
    Logger.log('Month folder: ' + params.monthFolder);

    const folderId = getOrCreateShiftFolder(
      params.shiftId,
      params.monthFolder
    );
    Logger.log('Folder ID: ' + folderId);

    const uploadedVendors = [];

    vendorsData.forEach(function (vendor) {
      Logger.log('Processing vendor: ' + vendor.vendorName);

      if (!vendor.ticketBase64) {
        Logger.log('No ticket for ' + vendor.vendorName);
        uploadedVendors.push({
          vendorId: vendor.vendorId,
          driveFileId: null,
          driveUrl: null
        });
        return;
      }

      const base64Data = vendor.ticketBase64.split(',')[1];
      const mimeType = vendor.ticketBase64.includes('png')
        ? 'image/png'
        : 'image/jpeg';
      const fileName = buildVendorTicketFileName_(
        vendor.vendorName,
        params.shiftId,
        mimeType
      );
      const blobBytes = Utilities.base64Decode(base64Data);
      const uploaded = driveUploadFile_(folderId, fileName, mimeType, blobBytes);
      Logger.log('Uploaded: ' + uploaded.id);

      uploadedVendors.push({
        vendorId: vendor.vendorId,
        driveFileId: uploaded.id,
        driveUrl: driveGetWebViewLink_(uploaded.id)
      });
    });

    appendToVendorsSheet(params, vendorsData, uploadedVendors);
    Logger.log('✅ Sheet updated');

    return buildResponse({
      success: true,
      folderId: folderId,
      vendors: uploadedVendors,
      sheetAppended: true
    });
  } catch (err) {
    Logger.log('ERROR uploadVendorTickets: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      error: true,
      code: 'UPLOAD_FAILED',
      message: err.toString()
    });
  }
}

// ============================================
// NUEVO: UPLOAD GUIDE INVOICE (VERIFACTU) 
// Carpeta por mes (YYYY-MM) dentro de la carpeta de facturas
// Nombre: GUIDE_NORMALIZADO_YYYY-MM_FACTURA[_NUMERO].pdf
// ============================================
function handleUploadGuideInvoice(params) {
  try {
    Logger.log('=== uploadGuideInvoice Request (VERIFACTU) ===');
    Logger.log('Guide: ' + params.guideName);
    Logger.log(
      'Invoice: ' + (params.invoiceNumber || '(sin número de factura)')
    );
    Logger.log('Month: ' + params.month);

    // Validar API Key (trim para evitar espacios invisibles)
    const apiKey = String(params.apiKey || '').trim();
    let storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    // Auto-bootstrap / autocorrección si llega la key esperada
    if (!apiKey || apiKey !== storedKey) {
      Logger.log(
        'ERROR: Invalid API Key (len=' +
          apiKey.length +
          ', storedLen=' +
          storedKey.length +
          ')'
      );
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        success: false,
        error: 'Invalid API key',
        code: 'UNAUTHORIZED'
      });
    }

    if (!params.guideId || !params.month || !params.pdfBase64) {
      Logger.log('ERROR: Missing required parameters');
      return buildResponse({
        success: false,
        error: 'Missing required parameters'
      });
    }

    // Carpeta del mes dentro de la carpeta de facturas (ej: "2025-11")
    const monthFolderId = getOrCreateInvoicesMonthFolder(params.month);
    Logger.log('Invoices month folder ID: ' + monthFolderId);

    // Normalizar nombre de guía según opción B
    const normalizedGuideName = normalizeGuideNameForInvoice(
      params.guideName || params.guideId
    );

    var invoicePart = '_FACTURA';
    if (params.invoiceNumber) {
      invoicePart += '_' + sanitizeFilename(params.invoiceNumber);
    }

    const fileName =
      normalizedGuideName + '_' + params.month + invoicePart + '.pdf';

    const pdfBytes = Utilities.base64Decode(params.pdfBase64);
    const uploaded = driveUploadFile_(monthFolderId, fileName, 'application/pdf', pdfBytes);
    Logger.log('PDF uploaded: ' + uploaded.id);

    return buildResponse({
      success: true,
      fileId: uploaded.id,
      fileName: uploaded.name,
      fileUrl: driveGetWebViewLink_(uploaded.id)
    });
  } catch (err) {
    Logger.log('ERROR uploadGuideInvoice: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      success: false,
      error: err.toString()
    });
  }
}

// NUEVO: borrar factura guía en Drive (resubida)
function handleDeleteGuideInvoice(params) {
  try {
    Logger.log('=== deleteGuideInvoice Request ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        success: false,
        error: 'Invalid API key',
        code: 'UNAUTHORIZED'
      });
    }

    Logger.log('fileId: ' + params.fileId);

    if (!params.fileId) {
      Logger.log('ERROR: Missing fileId');
      return buildResponse({
        success: false,
        error: 'Missing fileId'
      });
    }

    try {
      driveTrashFile_(params.fileId);
      Logger.log('File trashed: ' + params.fileId);
    } catch (e) {
      Logger.log(
        'WARN: File not found or cannot be deleted: ' + e.toString()
      );
      // No reventamos: es normal si el archivo ya no existe
    }

    return buildResponse({
      success: true,
      message: 'Archivo eliminado correctamente'
    });
  } catch (err) {
    Logger.log('ERROR deleteGuideInvoice: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      success: false,
      error: err.toString()
    });
  }
}

// ============================================
// DOWNLOAD GUIDE INVOICE FROM DRIVE
// ============================================
function handleDownloadGuideInvoice(params) {
  try {
    Logger.log('=== downloadGuideInvoice Request ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(PropertiesService.getScriptProperties().getProperty('API_KEY') || '').trim();
    if (!apiKey || apiKey !== storedKey) {
      return buildResponse({ error: true, message: 'Unauthorized' });
    }

    if (!params.fileId) {
      return buildResponse({ error: true, message: 'Missing fileId' });
    }

    // Only hand out files that hang from the invoices folder.
    if (!driveIsInFolder_(params.fileId, demoId_('INVOICES_FOLDER_ID'))) {
      return buildResponse({ error: true, message: 'File is outside the invoices folder' });
    }

    var file = Drive.Files.get(params.fileId, { fields: 'id,name,mimeType' });
    var bytes = Drive.Files.get(params.fileId, { alt: 'media' }).getBytes();
    var base64 = Utilities.base64Encode(bytes);

    return buildResponse({
      base64: base64,
      mimeType: file.mimeType,
      fileName: file.name
    });
  } catch (err) {
    Logger.log('ERROR downloadGuideInvoice: ' + err.toString());
    return buildResponse({ error: true, message: err.toString() });
  }
}

// Helper: carpeta de mes para FACTURAS (YYYY-MM como nombre)
function getOrCreateInvoicesMonthFolder(monthStr) {
  Logger.log('Looking for invoices month folder: ' + monthStr);
  return getOrCreateMonthFolderInYear_(demoId_('INVOICES_FOLDER_ID'), monthStr);
}

// Helper: normalización opción B
function normalizeGuideNameForInvoice(name) {
  if (!name) {
    return 'GUIDE';
  }

  // Quitar acentos
  var withoutAccents = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  // Mayúsculas
  var upper = withoutAccents.toUpperCase();
  // Espacios -> _
  var replaced = upper.replace(/\s+/g, '_');

  // Solo A-Z, 0-9 y _
  return replaced
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function validateTour(e) {
  try {
    Logger.log('=== validateTour Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = String(e.parameter.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized',
        code: 'UNAUTHORIZED'
      });
    }

    const fecha = e.parameter.fecha;
    const slot = e.parameter.slot;

    Logger.log('Fecha: ' + fecha);
    Logger.log('Slot: ' + slot);

    if (!fecha || !slot) {
      Logger.log('ERROR: Missing parameters');
      return buildResponse({
        error: true,
        message: 'Missing fecha or slot parameter',
        code: 'INVALID_REQUEST'
      });
    }

    const targetTime = SLOT_TIMES[slot];
    if (!targetTime) {
      Logger.log('ERROR: Invalid slot: ' + slot);
      return buildResponse({
        error: true,
        message: 'Invalid slot: ' + slot,
        code: 'INVALID_SLOT'
      });
    }

    Logger.log('Target time: ' + targetTime);

    const timeMin = new Date(fecha + 'T00:00:00');
    const timeMax = new Date(fecha + 'T23:59:59');

    Logger.log('Search range:');
    Logger.log('  TimeMin: ' + timeMin.toISOString());
    Logger.log('  TimeMax: ' + timeMax.toISOString());

    const events = calendarEventsListWithRetry(demoId_('CALENDAR_ID'), {
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      singleEvents: true,
      orderBy: 'startTime'
    });

    Logger.log(
      'Events found: ' + (events.items ? events.items.length : 0)
    );

    if (events.items && events.items.length > 0) {
      for (let i = 0; i < events.items.length; i++) {
        const event = events.items[i];

        if (!event.start || !event.start.dateTime) {
          Logger.log(
            'Event ' + i + ': No dateTime (all-day event?)'
          );
          continue;
        }

        const eventTime = new Date(event.start.dateTime);
        const hours = String(eventTime.getHours()).padStart(2, '0');
        const minutes = String(eventTime.getMinutes()).padStart(2, '0');
        const eventTimeStr = hours + ':' + minutes;

        Logger.log(
          'Event ' +
          i +
          ': ' +
          event.summary +
          ' at ' +
          eventTimeStr
        );

        if (eventTimeStr === targetTime) {
          Logger.log('✅ MATCH FOUND!');
          return buildResponse({
            exists: true,
            eventId: event.id,
            summary: event.summary || 'Sin título',
            startTime: eventTimeStr,
            endTime: event.end ? event.end.dateTime : null
          });
        }
      }
    }

    Logger.log(
      '❌ No event found for ' + fecha + ' at ' + targetTime
    );
    return buildResponse({
      exists: false,
      eventId: null,
      summary: null,
      startTime: null,
      endTime: null
    });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString(),
      code: 'INTERNAL_ERROR'
    });
  }
}

function addGuideToEvent(e) {
  try {
    Logger.log('=== addGuideToEvent Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized'
      });
    }

    const eventId = e.parameter.eventId;
    const guideEmail = e.parameter.guideEmail;

    if (!eventId || !guideEmail) {
      Logger.log('ERROR: Missing parameters');
      return buildResponse({
        error: true,
        message: 'Missing eventId or guideEmail'
      });
    }

    Logger.log('EventID: ' + eventId);
    Logger.log('Guide email: ' + guideEmail);

    const event = calendarGetEvent_(eventId);

    const attendees = event.attendees || [];
    const alreadyInvited = attendees.some(
      (a) => a.email === guideEmail
    );

    if (alreadyInvited) {
      Logger.log('Guide already invited');
      return buildResponse({
        success: true,
        alreadyInvited: true
      });
    }

    attendees.push({
      email: guideEmail,
      responseStatus: 'needsAction',
      optional: false
    });

    Calendar.Events.patch(
      { attendees: attendees, guestsCanSeeOtherGuests: true },
      demoId_('CALENDAR_ID'),
      eventId,
      { sendUpdates: 'none' }
    );

    Logger.log('✅ Guide added to event');
    return buildResponse({ success: true, invited: true });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString()
    });
  }
}

function removeGuideFromEvent(e) {
  try {
    Logger.log('=== removeGuideFromEvent Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized'
      });
    }

    const eventId = e.parameter.eventId;
    const guideEmail = e.parameter.guideEmail;

    if (!eventId || !guideEmail) {
      Logger.log('ERROR: Missing parameters');
      return buildResponse({
        error: true,
        message: 'Missing eventId or guideEmail'
      });
    }

    Logger.log('EventID: ' + eventId);
    Logger.log('Guide email: ' + guideEmail);

    const event = calendarGetEvent_(eventId);

    const attendees = event.attendees || [];
    const filteredAttendees = attendees.filter(
      (a) => a.email !== guideEmail
    );

    if (attendees.length === filteredAttendees.length) {
      Logger.log('Guide was not in attendees list');
      return buildResponse({
        success: true,
        notFound: true
      });
    }

    Calendar.Events.patch(
      { attendees: filteredAttendees },
      demoId_('CALENDAR_ID'),
      eventId,
      { sendUpdates: 'none' }
    );

    Logger.log('✅ Guide removed from event');
    return buildResponse({ success: true, removed: true });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString()
    });
  }
}

function parseGuestsFromDescription(description) {
  if (!description) return [];

  const guests = [];
  const lines = description
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (/^\d{14,}$/.test(line)) {
      const guest = { nombre: null, pax: null, telefono: null, notas: null };
      i++;

      while (
        i < lines.length &&
        (lines[i].toLowerCase().includes('experience') ||
          lines[i].toLowerCase().includes('tavern'))
      ) {
        i++;
      }

      if (i < lines.length && /^\d+\s+adults?/i.test(lines[i])) {
        guest.pax = parseInt(lines[i].match(/^(\d+)/)[1], 10);
        i++;
      }

      while (
        i < lines.length &&
        (lines[i].toLowerCase().includes('special requirements') ||
          lines[i].toLowerCase().includes('notes:') ||
          lines[i].startsWith('Total price:') ||
          lines[i].startsWith('Deposit:') ||
          lines[i].startsWith('Paid:') ||
          lines[i].toLowerCase().includes('promotion'))
      ) {
        i++;
      }

      if (
        i < lines.length &&
        lines[i].match(/\d{4}\s+\d{1,2}:\d{2}/)
      ) {
        i++;
      }

      if (
        i < lines.length &&
        !lines[i].includes('@') &&
        !lines[i].match(/^[\d\s\(\)\+\-]+$/) &&
        !lines[i].toLowerCase().includes('total') &&
        !lines[i].toLowerCase().includes('voucher')
      ) {
        guest.nombre = lines[i];
        i++;
      }

      if (i < lines.length && lines[i].includes('@')) {
        i++;
      }

      if (i < lines.length) {
        const currentLine = lines[i];

        const countryCodePattern =
          /^(US|CH|UK|ES|FR|DE|IT|AU|CA|NZ)-?\+?[\d\s\(\)\-]+/i;
        const phonePattern = /(\+?\d[\d\s\(\)\-]{6,})/;

        if (countryCodePattern.test(currentLine)) {
          const match = currentLine.match(countryCodePattern);
          guest.telefono = match[0]
            .split('(home)')[0]
            .split('(mobile)')[0]
            .split('(work)')[0]
            .trim()
            .replace(/\($/, '');
          i++;
        } else if (phonePattern.test(currentLine)) {
          const match = currentLine.match(phonePattern);
          guest.telefono = match[1]
            .split('(home)')[0]
            .split('(mobile)')[0]
            .split('(work)')[0]
            .trim()
            .replace(/\($/, '');
          i++;
        } else {
          for (let j = i - 6; j < i; j++) {
            if (j >= 0 && lines[j]) {
              const noteLine = lines[j];
              const notePhoneMatch = noteLine.match(
                /(?:phone|tel|number|móvil|teléfono|contact)[:\s]+(\+?\d[\d\s\(\)\-]{7,})/i
              );
              if (notePhoneMatch) {
                guest.telefono = notePhoneMatch[1].trim();
                break;
              }
              const digitsMatch = noteLine.match(/(\+?\d{10,})/);
              if (
                digitsMatch &&
                !noteLine.toLowerCase().includes('total') &&
                !noteLine.toLowerCase().includes('price')
              ) {
                guest.telefono = digitsMatch[1].trim();
                break;
              }
            }
          }
        }
      }

      if (guest.nombre || guest.pax || guest.telefono) {
        guests.push(guest);
      }
    }
    i++;
  }

  return guests;
}

function getPaxFromSummary(summary) {
  if (!summary) return 0;
  const text = String(summary);
  const matches = text.match(/\[(\d+)\]/g);
  if (!matches || matches.length === 0) return 0;

  let pax = 0;
  matches.forEach(function (match) {
    const value = parseInt(match.replace(/\[|\]/g, ''), 10);
    if (!isNaN(value) && value > pax) {
      pax = value;
    }
  });

  return pax;
}

function calculateTotalPax(guests, summary) {
  let totalPax = 0;
  (guests || []).forEach(function (guest) {
    if (guest && guest.pax) {
      totalPax += guest.pax;
    }
  });

  if (totalPax <= 0) {
    const summaryPax = getPaxFromSummary(summary);
    if (summaryPax > 0) {
      totalPax = summaryPax;
    }
  }

  return totalPax;
}

function getEventDetails(e) {
  try {
    Logger.log('=== getEventDetails Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized',
        code: 'UNAUTHORIZED'
      });
    }

    const eventId = e.parameter.eventId;

    if (!eventId) {
      Logger.log('ERROR: Missing eventId');
      return buildResponse({
        error: true,
        message: 'Missing eventId parameter',
        code: 'INVALID_REQUEST'
      });
    }

    Logger.log('Fetching event: ' + eventId);

    const event = calendarGetEvent_(eventId);

    const guests = parseGuestsFromDescription(event.description);

    const totalPax = calculateTotalPax(guests, event.summary);

    let startTime = 'N/A';
    if (event.start && event.start.dateTime) {
      const eventDate = new Date(event.start.dateTime);
      const hours = String(eventDate.getHours()).padStart(2, '0');
      const minutes = String(eventDate.getMinutes()).padStart(2, '0');
      startTime = hours + ':' + minutes;
    }

    Logger.log('✅ Event retrieved');
    Logger.log('Guests: ' + guests.length);
    Logger.log('Total PAX: ' + totalPax);

    return buildResponse({
      summary: event.summary || 'Sin título',
      startTime: startTime,
      guests: guests,
      totalPax: totalPax,
      htmlLink: event.htmlLink
    });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);

    if (
      error.toString().includes('Not Found') ||
      error.toString().includes('404')
    ) {
      return buildResponse({
        error: true,
        message: 'Event not found',
        code: 'NOT_FOUND'
      });
    }

    return buildResponse({
      error: true,
      message: error.toString(),
      code: 'INTERNAL_ERROR'
    });
  }
}

function getAssignedTours(e) {
  try {
    Logger.log('=== getAssignedTours Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized',
        code: 'UNAUTHORIZED'
      });
    }

    const startDate = e.parameter.startDate;
    const endDate = e.parameter.endDate;
    const guideEmail = e.parameter.guideEmail;

    if (!startDate || !endDate) {
      Logger.log('ERROR: Missing date parameters');
      return buildResponse({
        error: true,
        message: 'Missing startDate or endDate',
        code: 'INVALID_REQUEST'
      });
    }

    Logger.log('Date range: ' + startDate + ' to ' + endDate);
    Logger.log('Guide filter: ' + (guideEmail || 'ALL'));

    const timeMin = new Date(startDate + 'T00:00:00');
    const timeMax = new Date(endDate + 'T23:59:59');

    const events = calendarEventsListWithRetry(demoId_('CALENDAR_ID'), {
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 250
    });

    Logger.log(
      'Total events found: ' +
      (events.items ? events.items.length : 0)
    );

    const assignments = [];

    if (events.items && events.items.length > 0) {
      events.items.forEach(function (event) {
        if (!event.start || !event.start.dateTime) {
          return;
        }

        if (!event.attendees || event.attendees.length === 0) {
          return;
        }

        const guides = event.attendees.filter(function (att) {
          if (guideEmail) {
            return att.email === guideEmail;
          }
          return (
            att.email && att.email.toLowerCase() !== 'bookings@example.com'
          );
        });

        if (guides.length === 0) {
          return;
        }

        const eventDate = new Date(event.start.dateTime);
        const fecha = eventDate.toISOString().split('T')[0];
        const hours = String(eventDate.getHours()).padStart(2, '0');
        const minutes = String(eventDate.getMinutes()).padStart(2, '0');
        const startTime = hours + ':' + minutes;

        let slot = 'DESCONOCIDO';
        if (startTime === '12:00') slot = 'MAÑANA';
        else if (startTime === '17:15') slot = 'T1';
        else if (startTime === '18:15') slot = 'T2';
        else if (startTime === '19:15') slot = 'T3';

        const guests = parseGuestsFromDescription(event.description);

        const totalPax = calculateTotalPax(guests, event.summary);

        guides.forEach(function (guide) {
          assignments.push({
            eventId: event.id,
            fecha: fecha,
            slot: slot,
            startTime: startTime,
            startDateTime: (event.start && event.start.dateTime) ? event.start.dateTime : null,
            created: event.created || null,
            status: event.status || null,
            tourName: event.summary || 'Tour sin nombre',
            guideEmail: guide.email,
            guideName:
              guide.displayName || guide.email.split('@')[0],
            guests: guests,
            totalPax: totalPax,
            htmlLink: event.htmlLink
          });
        });
      });
    }

    Logger.log('✅ Assignments processed: ' + assignments.length);

    return buildResponse({
      assignments: assignments,
      count: assignments.length
    });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString(),
      code: 'INTERNAL_ERROR'
    });
  }
}

function getUnassignedTours(e) {
  try {
    Logger.log('=== getUnassignedTours Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized',
        code: 'UNAUTHORIZED'
      });
    }

    const startDate = e.parameter.startDate;
    const endDate = e.parameter.endDate;

    if (!startDate || !endDate) {
      Logger.log('ERROR: Missing date parameters');
      return buildResponse({
        error: true,
        message: 'Missing startDate or endDate',
        code: 'INVALID_REQUEST'
      });
    }

    Logger.log('Date range: ' + startDate + ' to ' + endDate);

    const timeMin = new Date(startDate + 'T00:00:00');
    const timeMax = new Date(endDate + 'T23:59:59');

      const events = calendarEventsListWithRetry(demoId_('CALENDAR_ID'), {
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: 250
      });

    Logger.log(
      'Total events found: ' +
      (events.items ? events.items.length : 0)
    );

    const debugEnabled = String(e.parameter.debug || '') === '1';
    const startTimeCounts = {};
    let missingDateTimeCount = 0;
    let hasGuidesCount = 0;
    let unknownSlotCount = 0;
    let earliestEventDate = null;
    let latestEventDate = null;

    const tours = [];

    if (events.items && events.items.length > 0) {
      events.items.forEach(function (event) {
        if (!event.start || !event.start.dateTime) {
          missingDateTimeCount++;
          return;
        }

        const attendees = event.attendees || [];
        const guides = attendees.filter(function (att) {
          return att.email && att.email.toLowerCase() !== 'bookings@example.com';
        });

        if (guides.length > 0) {
          hasGuidesCount++;
          return;
        }

        const eventDate = new Date(event.start.dateTime);
        const fecha = eventDate.toISOString().split('T')[0];
        const hours = String(eventDate.getHours()).padStart(2, '0');
        const minutes = String(eventDate.getMinutes()).padStart(2, '0');
        const startTime = hours + ':' + minutes;
        startTimeCounts[startTime] = (startTimeCounts[startTime] || 0) + 1;

        const eventIso = eventDate.toISOString();
        if (!earliestEventDate || eventIso < earliestEventDate) {
          earliestEventDate = eventIso;
        }
        if (!latestEventDate || eventIso > latestEventDate) {
          latestEventDate = eventIso;
        }

        let slot = 'DESCONOCIDO';
        if (startTime === '12:00') slot = 'MAÑANA';
        else if (startTime === '17:15') slot = 'T1';
        else if (startTime === '18:15') slot = 'T2';
        else if (startTime === '19:15') slot = 'T3';
        if (slot === 'DESCONOCIDO') {
          unknownSlotCount++;
        }

        const guests = parseGuestsFromDescription(event.description);

        const totalPax = calculateTotalPax(guests, event.summary);

        tours.push({
          eventId: event.id,
          fecha: fecha,
          slot: slot,
          startTime: startTime,
          tourName: event.summary || 'Tour sin nombre',
          pax: totalPax,
          htmlLink: event.htmlLink
        });
      });
    }

    Logger.log('ƒo. Unassigned tours processed: ' + tours.length);

    const response = {
      tours: tours,
      count: tours.length
    };

    if (debugEnabled) {
      response.debug = {
        totalEvents: events.items ? events.items.length : 0,
        missingDateTimeCount: missingDateTimeCount,
        hasGuidesCount: hasGuidesCount,
        unknownSlotCount: unknownSlotCount,
        earliestEventDate: earliestEventDate,
        latestEventDate: latestEventDate,
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        startTimeCounts: startTimeCounts
      };
    }

    return buildResponse(response);
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString(),
      code: 'INTERNAL_ERROR'
    });
  }
}

function getGuideAssignmentCount(e) {
  try {
    Logger.log('=== getGuideAssignmentCount Request ===');
    Logger.log('Parameters: ' + JSON.stringify(e.parameter));

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        message: 'Unauthorized',
        code: 'UNAUTHORIZED'
      });
    }

    const startDate = e.parameter.startDate;
    const endDate = e.parameter.endDate;

    if (!startDate || !endDate) {
      Logger.log('ERROR: Missing date parameters');
      return buildResponse({
        error: true,
        message: 'Missing startDate or endDate',
        code: 'INVALID_REQUEST'
      });
    }

    Logger.log('Date range: ' + startDate + ' to ' + endDate);

    const timeMin = new Date(startDate + 'T00:00:00');
    const timeMax = new Date(endDate + 'T23:59:59');

      const events = calendarEventsListWithRetry(demoId_('CALENDAR_ID'), {
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: true,
        orderBy: 'startTime',
        maxResults: 250
      });

    Logger.log(
      'Total events found: ' +
      (events.items ? events.items.length : 0)
    );

    const counts = {};

    if (events.items && events.items.length > 0) {
      events.items.forEach(function (event) {
        if (!event.start || !event.start.dateTime) {
          return;
        }

        if (!event.attendees || event.attendees.length === 0) {
          return;
        }

        const guides = event.attendees.filter(function (att) {
          return att.email && att.email.toLowerCase() !== 'bookings@example.com';
        });

        if (guides.length === 0) {
          return;
        }

        guides.forEach(function (guide) {
          const email = guide.email;
          if (!counts[email]) {
            counts[email] = {
              email: email,
              name: guide.displayName || email.split('@')[0],
              count: 0
            };
          }
          counts[email].count += 1;
        });
      });
    }

    Logger.log('ƒo. Assignment counts processed: ' + Object.keys(counts).length);

    return buildResponse({
      counts: counts
    });
  } catch (error) {
    Logger.log('ERROR: ' + error.toString());
    Logger.log('Stack: ' + error.stack);
    return buildResponse({
      error: true,
      message: error.toString(),
      code: 'INTERNAL_ERROR'
    });
  }
}

function resolveRootDriveFolderId() {
  Logger.log('Verifying root Drive folder: ' + demoId_('ROOT_FOLDER_ID'));
  Drive.Files.get(demoId_('ROOT_FOLDER_ID'), { fields: 'id' });
  return demoId_('ROOT_FOLDER_ID');
}

function getOrCreateShiftFolder(shiftId, monthFolder) {
  Logger.log('Getting/creating folder structure...');
  Logger.log('Month: ' + monthFolder + ', Shift: ' + shiftId);

  const rootFolderId = resolveRootDriveFolderId();
  Logger.log('Root folder ID: ' + rootFolderId);

  var monthFolderId = getOrCreateMonthFolderInYear_(rootFolderId, monthFolder);

  var shiftFolderObj = driveFindFolder_(monthFolderId, shiftId);
  if (shiftFolderObj.length > 0) {
    Logger.log('Shift folder exists: ' + shiftFolderObj[0].id);
    return shiftFolderObj[0].id;
  }

  const newShiftFolder = driveCreateFolder_(monthFolderId, shiftId);
  Logger.log('Created shift folder: ' + newShiftFolder.id);
  return newShiftFolder.id;
}

function normalizeVendorNameForMatch_(name) {
  return String(name || '')
    .replace(/^\d+\s+/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function sanitizeTicketToken_(value) {
  var text = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return text || 'NA';
}

function parseShiftIdForTicketName_(shiftId) {
  var raw = String(shiftId || '').trim();
  var parts = raw.split('_');
  return {
    fecha: sanitizeTicketToken_(parts[0] || 'DATE'),
    slot: sanitizeTicketToken_(parts.slice(1).join('_') || 'SLOT')
  };
}

function getTicketFileExtension_(mimeType) {
  return String(mimeType || '').indexOf('png') !== -1 ? 'png' : 'jpg';
}

function buildVendorTicketFileName_(vendorName, shiftId, mimeType) {
  var shift = parseShiftIdForTicketName_(shiftId);
  var vendor = sanitizeTicketToken_(vendorName || 'vendor');
  var ext = getTicketFileExtension_(mimeType);
  return vendor + '_' + shift.fecha + '_' + shift.slot + '_ticket.' + ext;
}

// ============================================
// LEGACY: BATCH WRITE (MANTENER)
// ============================================
function appendToVendorsSheet(
  params,
  vendorsData,
  uploadedVendors
) {
  Logger.log('Appending to sheet (batch unificado)...');

  const vendorsSheetId = vendorsSheetIdToWrite_(params.fecha);
  const sheetTitle = getOrCreateMonthSheetTitle_(vendorsSheetId, params.fecha);

  const feedback = params.postTourFeedback || '';

  const rows = vendorsData.map(function (vendor, idx) {
    return [
      Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd HH:mm:ss'),
      params.fecha,
      params.slot,
      params.guideName,
      params.numPax,
      vendor.vendorName,
      vendor.importe,
      uploadedVendors[idx].driveUrl || '',
      idx === 0 ? feedback : ''
    ];
  });

  sheetsAppendRows_(vendorsSheetId, sheetTitle, rows);
  Logger.log('✅ Batch consolidated ' + rows.length + ' rows to ' + sheetTitle);

}

function normalizeVendorName(name) {
  if (!name) return '';
  return String(name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getVendorCosts(e) {
  try {
    Logger.log('=== getVendorCosts Request ===');

    const apiKey = e.parameter.apiKey;
    const storedKey =
      PropertiesService.getScriptProperties().getProperty('API_KEY');

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    const vendorName = e.parameter.vendorName || null;
    const startDate = e.parameter.startDate || null;
    const endDate = e.parameter.endDate || null;
    const normalizedVendorName = normalizeVendorName(vendorName);

    Logger.log(
      'Filters - Vendor: ' +
      vendorName +
      ', Start: ' +
      startDate +
      ', End: ' +
      endDate
    );

    // 1. Leer todas las pestañas de cada archivo del periodo, una llamada por archivo
    const valueRanges = [];
    vendorsSheetIdsToRead_(startDate, endDate).forEach(function (spreadsheetId) {
      const ranges = sheetsGetSheetTitles_(spreadsheetId).map(function (t) { return "'" + t + "'!A:I"; });
      valueRanges.push.apply(valueRanges, sheetsBatchGet_(spreadsheetId, ranges).valueRanges || []);
    });

    const costs = [];

    // 2. Procesar cada hoja
    valueRanges.forEach(range => {
      const rows = range.values;
      if (!rows || rows.length < 2) return; // Skip empty or header-only sheets

      // Empezamos desde i=1 para saltar la cabecera de cada hoja
      for (let i = 1; i < rows.length; i++) {
        const rawRow = rows[i];
        if (!rawRow || rawRow.length < 6) continue;
        const row = rawRow.map(function (value) { return String(value == null ? '' : value).replace(/^'/, ''); });

        const fechaStr = normalizeSheetDateToISO_(row[1]);
        if (!fechaStr) continue;

        const cost = {
          timestamp: String(row[0] || ''),
          fecha: fechaStr,
          slot: row[2] || '',
          guideName: row[3] || '',
          numPax: sheetNumberOrText_(row[4] || ''),
          vendorName: row[5] || '',
          importe: sheetNumberOrText_(row[6] || ''),
          ticketUrl: row[7] || '',
          feedback: row[8] || ''
        };

        // Normalizar nombre del sheet (ignorar numero inicial "7 Mesón Nube" -> "Mesón Nube")
        const sheetVendorName = cost.vendorName.replace(/^\d+\s+/, '');
        const normalizedSheetVendorName = normalizeVendorName(sheetVendorName);
        const normalizedRawVendorName = normalizeVendorName(cost.vendorName);

        if (
          vendorName &&
          normalizedSheetVendorName !== normalizedVendorName &&
          normalizedRawVendorName !== normalizedVendorName
        ) continue;
        if (startDate && cost.fecha < startDate) continue;
        if (endDate && cost.fecha > endDate) continue;

        costs.push(cost);
      }
    });

    Logger.log('✅ Costs retrieved: ' + costs.length);

    return buildResponse({
      costs: costs,
      count: costs.length
    });
  } catch (err) {
    Logger.log('ERROR getVendorCosts: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      error: true,
      code: 'FETCH_FAILED',
      message: err.toString()
    });
  }
}

function handleUploadInvoice(params) {
  try {
    Logger.log('=== uploadInvoice Request (LEGACY) ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    if (
      !params.guideId ||
      !params.invoiceNumber ||
      !params.month ||
      !params.pdfBase64
    ) {
      Logger.log('ERROR: Missing required parameters');
      return buildResponse({
        error: true,
        code: 'MISSING_PARAMS',
        message: 'Missing required parameters'
      });
    }

    Logger.log('Guide: ' + params.guideName);
    Logger.log('Invoice: ' + params.invoiceNumber);
    Logger.log('Month: ' + params.month);

    const folderParentId = demoId_('INVOICES_FOLDER_ID');
    const monthFolderId = getOrCreateMonthFolder(
      folderParentId,
      params.month
    );
    Logger.log('Month folder ID: ' + monthFolderId);

    const pdfFileName = sanitizeFilename(params.guideName) + '_' + sanitizeFilename(params.invoiceNumber) + '.pdf';
    const pdfBlobBytes = Utilities.base64Decode(params.pdfBase64);
    const uploaded = driveUploadFile_(monthFolderId, pdfFileName, 'application/pdf', pdfBlobBytes);
    Logger.log('PDF uploaded: ' + uploaded.id);

    return buildResponse({
      success: true,
      driveFileId: uploaded.id,
      driveUrl: driveGetWebViewLink_(uploaded.id),
      fileName: uploaded.name
    });
  } catch (err) {
    Logger.log('ERROR uploadInvoice: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      error: true,
      code: 'UPLOAD_FAILED',
      message: err.toString()
    });
  }
}

function getOrCreateMonthFolder(parentFolderId, monthStr) {
  const [year, month] = monthStr.split('-');
  const monthNames = [
    'ENE',
    'FEB',
    'MAR',
    'ABR',
    'MAY',
    'JUN',
    'JUL',
    'AGO',
    'SEP',
    'OCT',
    'NOV',
    'DIC'
  ];
  const monthAbbr = monthNames[parseInt(month, 10) - 1];
  const yearShort = year.slice(-2);
  const folderName = monthAbbr + '_' + yearShort;

  Logger.log('Looking for folder: ' + folderName);

  return getOrCreateMonthFolderInYear_(parentFolderId, folderName);
}

function sanitizeFilename(str) {
  if (!str) {
    return '';
  }
  return str
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function buildResponse(data) {
  Logger.log('=== RESPONSE ===');
  Logger.log(JSON.stringify(data));

  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function testUploadGuideInvoice() {
  const pdfContent =
    '%PDF-1.4\n1 0 obj\n<<\n/Type /Catalog\n/Pages 2 0 R\n>>\nendobj\n2 0 obj\n<<\n/Type /Pages\n/Kids [3 0 R]\n/Count 1\n>>\nendobj\n3 0 obj\n<<\n/Type /Page\n/Parent 2 0 R\n/MediaBox [0 0 612 792]\n>>\nendobj\nxref\n0 4\n0000000000 65535 f\n0000000009 00000 n\n0000000056 00000 n\n0000000115 00000 n\ntrailer\n<<\n/Size 4\n/Root 1 0 R\n>>\nstartxref\n190\n%%EOF';
  const pdfBase64 = Utilities.base64Encode(pdfContent);
  const apiKey = String(
    PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
  ).trim();

  const result = handleUploadGuideInvoice({
    apiKey: apiKey,
    guideId: 'test-guide-123',
    guideName: 'Ariadna Sol',
    invoiceNumber: '2025/042',
    month: '2025-10',
    pdfBase64: pdfBase64
  });

  Logger.log('=== TEST RESULT ===');
  Logger.log(result.getContent());
}

// ============================================
// SYNC CANCELLATIONS: VERIFY EVENTS BATCH
// ============================================
function checkEventsStatus(params) {
  try {
    Logger.log('=== checkEventsStatus Request ===');

    const apiKey = String(params.apiKey || '').trim();
    const storedKey = String(
      PropertiesService.getScriptProperties().getProperty('API_KEY') || ''
    ).trim();

    if (!apiKey || apiKey !== storedKey) {
      Logger.log('ERROR: Invalid API Key');
      return buildResponse({
        error: true,
        code: 'UNAUTHORIZED',
        message: 'Invalid API key'
      });
    }

    const eventIds = JSON.parse(params.eventIds || '[]');
    Logger.log('Checking ' + eventIds.length + ' events');

    const results = {};
    const statuses = {};
    try {
      var pageToken;
      do {
        var page = calendarListEvents_({ maxResults: 2500, pageToken: pageToken, showDeleted: true });
        (page.items || []).forEach(function (event) {
          statuses[event.id] = event.status || 'unknown';
        });
        pageToken = page.nextPageToken;
      } while (pageToken);
      eventIds.forEach(function (eventId) {
        results[eventId] = Object.prototype.hasOwnProperty.call(statuses, eventId)
          ? statuses[eventId] : 'NOT_FOUND';
      });
    } catch (listError) {
      Logger.log('Error listing events: ' + listError.toString());
      eventIds.forEach(function (eventId) { results[eventId] = 'ERROR'; });
    }

    Logger.log('Check complete');

    return buildResponse({
      success: true,
      results: results
    });

  } catch (err) {
    Logger.log('ERROR checkEventsStatus: ' + err.toString());
    Logger.log('Stack: ' + err.stack);
    return buildResponse({
      error: true,
      message: err.toString()
    });
  }
}

// Helper: rotate Apps Script API key from CLI (clasp run)
function rotateApiKey(apiKey) {
  let newKey = '';
  if (typeof apiKey === 'string') {
    newKey = apiKey.trim();
  } else if (apiKey && apiKey.apiKey) {
    newKey = String(apiKey.apiKey).trim();
  }

  if (!newKey) {
    throw new Error('Missing apiKey');
  }

  const props = PropertiesService.getScriptProperties();
  props.setProperty('API_KEY', newKey);
  return { ok: true };
}

// ============================================
// ALMACENAMIENTO POR AÑO
// ============================================

// Nombres de mes que usa la app: Tickets-ENE_26 (tickets), 2026-01 y ENE_26 (facturas).
function yearOfMonthFolder_(name) {
  var byNumber = String(name).match(/^(\d{4})-(?:0[1-9]|1[0-2])$/);
  if (byNumber) return byNumber[1];
  var byLetters = String(name).match(/^(?:Tickets-)?(?:ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SEP|OCT|NOV|DIC)_(\d{2})$/);
  return byLetters ? '20' + byLetters[1] : null;
}

// Raíz / AAAA / mes. Un mes que ya exista suelto en la raíz se sigue usando donde está.
function getOrCreateMonthFolderInYear_(rootId, monthFolder) {
  var loose = driveFindFolder_(rootId, monthFolder);
  if (loose.length > 0) return loose[0].id;

  var year = yearOfMonthFolder_(monthFolder);
  if (!year) {
    Logger.log('WARN: month folder without a recognisable year, created in the root: ' + monthFolder);
    return driveCreateFolder_(rootId, monthFolder).id;
  }

  var yearFolders = driveFindFolder_(rootId, year);
  var yearFolderId = yearFolders.length > 0 ? yearFolders[0].id : driveCreateFolder_(rootId, year).id;
  var existing = driveFindFolder_(yearFolderId, monthFolder);
  return existing.length > 0 ? existing[0].id : driveCreateFolder_(yearFolderId, monthFolder).id;
}

// VENDORS_SHEET_ID guarda los costes hasta este año. Los siguientes tienen un
// archivo cada uno, con su ID en la propiedad VENDORS_SHEET_ID_AAAA.
const ORIGINAL_VENDORS_SHEET_LAST_YEAR = 2026;

function lastVendorCostsYear_() {
  return new Date().getFullYear() + 1;
}

// La original se lee siempre: puede tener costes de años posteriores escritos antes del reparto.
function vendorsSheetIdsToRead_(startDate, endDate) {
  var props = PropertiesService.getScriptProperties();
  var ids = [demoId_('VENDORS_SHEET_ID')];
  for (var year = ORIGINAL_VENDORS_SHEET_LAST_YEAR + 1; year <= lastVendorCostsYear_(); year++) {
    if (startDate && year + '-12-31' < startDate) continue;
    if (endDate && year + '-01-01' > endDate) continue;
    var id = props.getProperty('VENDORS_SHEET_ID_' + year);
    if (id) ids.push(id);
  }
  return ids;
}

function vendorsSheetIdToWrite_(fecha) {
  var day = new Date(fecha + 'T12:00:00Z');
  var isRealDay = !isNaN(day.getTime()) && day.toISOString().slice(0, 10) === fecha;
  var year = day.getUTCFullYear();
  if (!isRealDay || year > lastVendorCostsYear_()) throw new Error('Invalid cost date: ' + fecha);

  var id = year <= ORIGINAL_VENDORS_SHEET_LAST_YEAR
    ? demoId_('VENDORS_SHEET_ID')
    : PropertiesService.getScriptProperties().getProperty('VENDORS_SHEET_ID_' + year) || createVendorsSheet_(year);
  if (Drive.Files.get(id, { fields: 'trashed' }).trashed) {
    throw new Error('The ' + year + ' vendor costs spreadsheet is in the Drive trash: restore it to continue.');
  }
  return id;
}

// El cerrojo evita dos archivos del mismo año si llegan dos costes a la vez.
function createVendorsSheet_(year) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var existing = props.getProperty('VENDORS_SHEET_ID_' + year);
    if (existing) return existing;
    var id = Sheets.Spreadsheets.create({ properties: { title: 'Proveedores demo ' + year } }).spreadsheetId;
    props.setProperty('VENDORS_SHEET_ID_' + year, id);
    return id;
  } finally {
    lock.releaseLock();
  }
}
