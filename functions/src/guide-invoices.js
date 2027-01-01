const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const axios = require('axios');
const { APP_URL, MANAGER_EMAIL } = require('./shared');
const { sendEmail, getEmailTemplate, calculateSalary } = require('./vendor-costs');

const appsScriptUrl = defineSecret('APPS_SCRIPT_URL');
const appsScriptKey = defineSecret('APPS_SCRIPT_API_KEY');
const ACCOUNTING_EMAIL = process.env.ACCOUNTING_EMAIL || 'accounting@example.com';
// Código gRPC con el que Firestore rechaza create() cuando el documento ya existe.
const GRPC_ALREADY_EXISTS = 6;

async function uploadToGoogleDrive(params) {
  const APPS_SCRIPT_URL = appsScriptUrl.value();

  if (!APPS_SCRIPT_URL) {
    throw new Error('APPS_SCRIPT_URL not configured');
  }

  try {
    const response = await axios.post(APPS_SCRIPT_URL, {
      action: 'uploadGuideInvoice',
      apiKey: appsScriptKey.value(),
      guideId: params.guideId,
      guideName: params.guideName,
      month: params.month,
      invoiceNumber: params.invoiceNumber,
      pdfBase64: params.pdfBase64
    }, {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      timeout: 15000
    });

    const result = response.data;

    if (!result.success) {
      throw new Error(result.error || 'Upload failed');
    }

    return {
      fileId: result.fileId,
      fileName: result.fileName,
      fileUrl: result.fileUrl
    };
  } catch (error) {
    if (error.code === 'ECONNABORTED') {
      logger.error('Timeout uploading to Drive via Apps Script', {
        action: 'uploadGuideInvoice',
        timeoutMs: 15000,
        error: error.message
      });
    }
    logger.error('Error uploading to Drive', { error: error.message });
    throw error;
  }
}

async function downloadFromGoogleDrive(fileId) {
  const APPS_SCRIPT_URL = appsScriptUrl.value();
  if (!APPS_SCRIPT_URL) throw new Error('APPS_SCRIPT_URL not configured');

  let response;
  try {
    response = await axios.post(APPS_SCRIPT_URL, {
      action: 'downloadGuideInvoice',
      apiKey: appsScriptKey.value(),
      fileId
    }, {
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      timeout: 15000
    });
  } catch (error) {
    if (error.code === 'ECONNABORTED') {
      logger.error('Timeout downloading from Drive via Apps Script', {
        action: 'downloadGuideInvoice',
        timeoutMs: 15000,
        fileId,
        error: error.message
      });
    }
    throw error;
  }

  const result = response.data;
  if (result.error) throw new Error(result.message || 'Drive download failed');
  if (!result.base64) throw new Error('Apps Script did not return the file');
  return result;
}

function extractDriveFileId(urlOrId) {
  if (!urlOrId) return null;

  const normalized = String(urlOrId).trim();
  if (!normalized) return null;

  const drivePathMatch = normalized.match(/\/d\/([^/]+)/);
  if (drivePathMatch) return drivePathMatch[1].trim();

  const queryParamMatch = normalized.match(/[?&]id=([^&]+)/);
  if (queryParamMatch) return queryParamMatch[1].trim();

  if (!normalized.includes('/') && !normalized.includes('?')) {
    return normalized;
  }

  return null;
}

async function deleteFromGoogleDrive(fileId) {
  const APPS_SCRIPT_URL = appsScriptUrl.value();

  logger.info('>>> START deleteFromGoogleDrive', { fileId });

  if (!APPS_SCRIPT_URL) {
    throw new Error('APPS_SCRIPT_URL not configured (empty value)');
  }

  try {
    const payload = {
      action: 'deleteGuideInvoice',
      apiKey: appsScriptKey.value(),
      fileId
    };

    const response = await fetch(APPS_SCRIPT_URL.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });

    const result = await response.text();

    let parsed;
    try {
      parsed = JSON.parse(result);
    } catch (parseError) {
      throw new Error(`Invalid JSON response: ${result}`);
    }

    if (!response.ok || parsed.error) {
      throw new Error(parsed.message || parsed.error || `HTTP ${response.status}`);
    }

    logger.info('<<< END deleteFromGoogleDrive SUCCESS', { fileId });
    return parsed;
  } catch (error) {
    logger.error('<<< END deleteFromGoogleDrive ERROR', {
      fileId,
      error: error.message
    });

    throw error;
  }
}

async function sendGuideInvoicesNoDataEmail(invoiceMonth) {
  return null;
}

async function sendGuideInvoicesCriticalErrorEmail(invoiceMonth, errorMessage) {
  return sendEmail({
    to: MANAGER_EMAIL,
    subject: `❌ Error generating reports ${invoiceMonth}`,
    html: getEmailTemplate(`
      <h2>Critical error generating reports</h2>
      <p>An error occurred while automatically generating reports for <strong>${invoiceMonth}</strong>.</p>
      <div class="alert">
        <strong>Error:</strong> ${errorMessage}
      </div>
    `)
  });
}

function resolveTargetMonth(monthParam) {
  if (monthParam) {
    const match = /^([0-9]{4})-([0-9]{2})$/.exec(monthParam);
    if (!match) {
      throw new HttpsError('invalid-argument', 'Formato de mes inválido, use YYYY-MM');
    }

    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) {
      throw new HttpsError('invalid-argument', 'Mes fuera de rango');
    }

    return new Date(Date.UTC(year, monthIndex, 1));
  }

  const today = new Date();
  const currentMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const targetMonth = new Date(currentMonth);
  targetMonth.setUTCMonth(targetMonth.getUTCMonth() - 1);
  return targetMonth;
}

async function generateGuideInvoicesForMonth(targetMonthDate, { notifyManager = true } = {}) {
  const db = getFirestore();

  const year = targetMonthDate.getUTCFullYear();
  const month = String(targetMonthDate.getUTCMonth() + 1).padStart(2, '0');
  const invoiceMonth = `${year}-${month}`;

  const startDate = `${year}-${month}-01`;
  const lastDay = new Date(Date.UTC(year, targetMonthDate.getUTCMonth() + 1, 0)).getUTCDate();
  const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

  logger.info('Procesando mes', { invoiceMonth, startDate, endDate });

  const guidesSnap = await db.collection('guides')
    .where('estado', '==', 'activo')
    .get();

  if (guidesSnap.empty) {
    logger.info('No hay guías activos');
    if (notifyManager) {
      try {
        await sendGuideInvoicesNoDataEmail(invoiceMonth);
      } catch (mailError) {
        logger.error('Error enviando email de "sin datos" al manager', {
          error: mailError.message,
          response: mailError.response?.data,
          stack: mailError.stack
        });
      }
    }
    return { invoiceMonth, generated: 0, errors: [], generatedGuides: [] };
  }

  let generated = 0;
  const generatedGuides = [];
  const errors = [];

  for (const guideDoc of guidesSnap.docs) {
    const guideId = guideDoc.id;
    const guide = guideDoc.data();

    try {
      const costsSnap = await db.collection('vendor_costs')
        .where('guideId', '==', guideId)
        .where('fecha', '>=', startDate)
        .where('fecha', '<=', endDate)
        .get();

      if (costsSnap.empty) {
        logger.info('Sin vendor costs para guía', { guideId, guideName: guide.nombre });
        continue;
      }

      let totalSalary = 0;
      const tours = [];
      const seenShiftIds = new Set();

      for (const docSnap of costsSnap.docs) {
        const cost = docSnap.data();

        if (cost.shiftId) {
          if (seenShiftIds.has(cost.shiftId)) {
            logger.warn('Vendor cost duplicado detectado, se omite en reporte', {
              guideId,
              guideName: guide.nombre,
              shiftId: cost.shiftId,
              fecha: cost.fecha,
              slot: cost.slot
            });
            continue;
          }
          seenShiftIds.add(cost.shiftId);
        }

        let salary = 0;
        try {
          salary = await calculateSalary(cost.numPax || 0);
        } catch (salErr) {
          logger.warn('Error calculando salario para tour individual, se usa 0', {
            guideId,
            fecha: cost.fecha,
            numPax: cost.numPax,
            error: salErr.message
          });
          salary = 0;
        }

        totalSalary += salary;

        tours.push({
          shiftId: cost.shiftId || null,
          fecha: cost.fecha,
          slot: cost.slot,
          tourDescription: cost.tourDescription,
          numPax: cost.numPax,
          salario: salary
        });
      }

      if (tours.length === 0) {
        logger.info('Todos los vendor_costs eran duplicados, nada que reportar', {
          guideId,
          guideName: guide.nombre
        });
        continue;
      }

      const invoiceId = `REPORT_${guideId}_${invoiceMonth}`;
      const invoiceRef = db.collection('guide_invoices').doc(invoiceId);

      // create() comprueba y escribe en una sola operación: falla si el reporte
      // ya existe. Si coinciden el cron y manualGenerateGuideInvoices, la segunda
      // ejecución no puede sobrescribir el reporte que creó la primera.
      try {
        await invoiceRef.create({
          invoiceId,
          guideId,
          guideName: guide.nombre,
          guideEmail: guide.email,
          guideDni: guide.dni || '',
          month: invoiceMonth,
          tours,
          totalSalary: parseFloat(totalSalary.toFixed(2)),
          status: 'MANAGER_REVIEW',
          editedByManager: false,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      } catch (createError) {
        if (createError.code === GRPC_ALREADY_EXISTS) {
          logger.info('Reporte ya existe, omitiendo', { invoiceId, guideId });
          continue;
        }
        throw createError;
      }

      logger.info('Reporte generado', {
        invoiceId,
        guideId,
        guideName: guide.nombre,
        totalSalary,
        toursCount: tours.length
      });

      generated++;
      generatedGuides.push({ name: guide.nombre, email: guide.email });
    } catch (error) {
      logger.error('Error procesando guía', { guideId, error: error.message });
      errors.push({ guideId, guideName: guide.nombre, error: error.message });
    }
  }

  logger.info('Generación completada', {
    total: guidesSnap.size,
    generated,
    errors: errors.length
  });

  const hasErrors = errors.length > 0;
  const summaryList = generatedGuides
    .map((guide) => `<li>${guide.name} (${guide.email || 'no email'})</li>`)
    .join('');

  const errorList = errors
    .map((err) => `<li>${err.guideName || err.guideId}: ${err.error}</li>`)
    .join('');

  if (notifyManager && generated === 0 && !hasErrors) {
    try {
      await sendGuideInvoicesNoDataEmail(invoiceMonth);
      logger.info('Resumen de "sin datos" enviado al manager correctamente');
    } catch (mailError) {
      logger.error('Error enviando email de "sin datos" al manager', {
        error: mailError.message,
        response: mailError.response?.data,
        stack: mailError.stack
      });
    }
  } else if (notifyManager && (generated > 0 || hasErrors)) {
    try {
      await sendEmail({
        to: MANAGER_EMAIL,
        subject: `Report generation summary ${invoiceMonth}: ${generated} created${hasErrors ? ' with issues' : ''}`,
        html: getEmailTemplate(`
          <h2>Automatic generation results</h2>
          <p>Processed month: <strong>${invoiceMonth}</strong>.</p>
          ${generated > 0
            ? `
            <p>Created <strong>${generated}</strong> report(s):</p>
            <ul>${summaryList}</ul>
            <a href="${APP_URL}/manager-invoices.html" class="button">Open manager panel</a>
          `
            : '<p>No new reports were generated.</p>'}
          ${hasErrors
            ? `
            <div class="alert">
              <strong>Issues:</strong>
              <ul>${errorList}</ul>
            </div>
          `
            : ''}
        `)
      });
      logger.info('Resumen enviado al manager correctamente');
    } catch (mailError) {
      logger.error('Error enviando email de resumen al manager', {
        error: mailError.message,
        response: mailError.response?.data,
        stack: mailError.stack
      });
      errors.push({ guideId: 'SYSTEM', guideName: 'Email Notification', error: mailError.message });
    }
  }

  if (hasErrors) {
    logger.warn('Errores durante generación', { errors });
  }

  return { invoiceMonth, generated, errors, generatedGuides };
}

exports.generateGuideInvoices = onSchedule({
  schedule: '1 0 1 * *',
  timeZone: 'UTC',
}, async () => {
  logger.info('Iniciando generación reportes de servicios (ejecución programada)');
  const targetMonthDate = resolveTargetMonth();
  const invoiceMonth = `${targetMonthDate.getUTCFullYear()}-${String(targetMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;

  try {
    const result = await generateGuideInvoicesForMonth(targetMonthDate);
    logger.info('Ejecución programada terminada', result);
  } catch (error) {
    logger.error('Error crítico generando reportes', {
      error: error.message,
      stack: error.stack
    });
    try {
      const emailSent = await sendGuideInvoicesCriticalErrorEmail(invoiceMonth, error.message);
      if (!emailSent) {
        logger.warn('No se pudo enviar email de error crítico al manager', {
          invoiceMonth
        });
      }
    } catch (mailError) {
      logger.warn('Falló el intento de notificación al manager por error crítico', {
        invoiceMonth,
        error: mailError.message
      });
    }
    throw error;
  }
});

exports.manualGenerateGuideInvoices = onCall({
  cors: true,
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }

  const targetMonth = data.month;
  if (!targetMonth) {
    throw new HttpsError('invalid-argument', 'Mes requerido (YYYY-MM)');
  }

  const notifyManager = data.notifyManager !== false;
  const targetMonthDate = new Date(`${targetMonth}-01T12:00:00Z`);

  try {
    const result = await generateGuideInvoicesForMonth(targetMonthDate, { notifyManager });
    return { success: true, ...result };
  } catch (error) {
    logger.error('Error manual generando reportes (FULL DEBUG)', {
      month: data?.month,
      message: error.message,
      stack: error.stack,
      raw: JSON.stringify(error)
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', `Error generando reportes: ${error.message}`);
  }
});

exports.refreshGuideInvoice = onCall({
  cors: true
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }

  if (!data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  const db = getFirestore();

  try {
    const invoiceRef = db.collection('guide_invoices').doc(data.invoiceId);
    const invoiceSnap = await invoiceRef.get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.status !== 'MANAGER_REVIEW' && invoice.status !== 'REJECTED') {
      throw new HttpsError('failed-precondition', 'Solo se pueden refrescar reportes en revisión o rechazados');
    }

    const invoiceMonth = invoice.month;
    const guideId = invoice.guideId;

    const [year, month] = invoiceMonth.split('-');
    const startDate = `${year}-${month}-01`;
    const lastDay = new Date(Date.UTC(parseInt(year), parseInt(month), 0)).getUTCDate();
    const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

    logger.info('Refrescando reporte', { invoiceId: data.invoiceId, guideId, invoiceMonth });

    const costsSnap = await db.collection('vendor_costs')
      .where('guideId', '==', guideId)
      .where('fecha', '>=', startDate)
      .where('fecha', '<=', endDate)
      .get();

    if (costsSnap.empty) {
      return { success: false, message: 'No se encontraron costes registrados para este periodo' };
    }

    let totalSalary = 0;
    const tours = [];
    const seenShiftIds = new Set();

    for (const docSnap of costsSnap.docs) {
      const cost = docSnap.data();

      if (cost.shiftId) {
        if (seenShiftIds.has(cost.shiftId)) continue;
        seenShiftIds.add(cost.shiftId);
      }

      let salary = 0;
      try {
        salary = await calculateSalary(cost.numPax || 0);
      } catch (salErr) {
        logger.warn('Error calculando salario en refresh, se usa 0', {
          guideId,
          fecha: cost.fecha,
          numPax: cost.numPax
        });
        salary = 0;
      }

      totalSalary += salary;

      tours.push({
        shiftId: cost.shiftId || null,
        fecha: cost.fecha,
        slot: cost.slot,
        tourDescription: cost.tourDescription,
        numPax: cost.numPax,
        salario: salary
      });
    }

    await invoiceRef.update({
      tours,
      totalSalary: parseFloat(totalSalary.toFixed(2)),
      updatedAt: FieldValue.serverTimestamp(),
      refreshedAt: FieldValue.serverTimestamp()
    });

    logger.info('Reporte refrescado con éxito', {
      invoiceId: data.invoiceId,
      toursCount: tours.length
    });

    return {
      success: true,
      count: tours.length,
      totalSalary: parseFloat(totalSalary.toFixed(2))
    };
  } catch (error) {
    logger.error('Error refrescando reporte', {
      invoiceId: data.invoiceId,
      error: error.message
    });
    if (error instanceof HttpsError) throw error;
    throw new HttpsError('internal', 'Error al refrescar el reporte');
  }
});

exports.managerSendToGuide = onCall({
  cors: true,
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }

  if (!data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  try {
    const db = getFirestore();
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.status !== 'MANAGER_REVIEW' && invoice.status !== 'REJECTED') {
      throw new HttpsError('failed-precondition', 'El reporte no está en estado de revisión');
    }

    const updateData = {
      status: 'PENDING_GUIDE_APPROVAL',
      managerSentToGuideAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };

    if (data.tours && data.totalSalary !== undefined) {
      updateData.tours = data.tours;
      updateData.totalSalary = parseFloat(data.totalSalary.toFixed(2));
      updateData.editedByManager = true;
      updateData.managerEditedAt = FieldValue.serverTimestamp();
    }

    await db.collection('guide_invoices').doc(data.invoiceId).update(updateData);

    try {
      await sendEmail({
        to: invoice.guideEmail,
        subject: `Service Report ${invoice.month} - Review required`,
        html: getEmailTemplate(`
          <h2>Your report is ready for review</h2>
          <p>Hello ${invoice.guideName},</p>
          <p>The manager has reviewed your report for <strong>${invoice.month}</strong>.</p>
          <p>Please open your dashboard to review and approve or reject it.</p>
          <a href="${APP_URL}/my-invoices.html" class="button">
            View Report
          </a>
        `)
      });
      logger.info('Reporte enviado a guía (email OK)', { invoiceId: data.invoiceId });
    } catch (mailError) {
      logger.error('Error enviando email al guía (DB actualizada OK)', {
        invoiceId: data.invoiceId,
        error: mailError.message,
        response: mailError.response?.body
      });
      return {
        success: true,
        warning: 'El reporte se marcó como enviado pero el email de notificación falló.'
      };
    }

    return { success: true };
  } catch (error) {
    logger.error('Error enviando reporte a guía', {
      invoiceId: data.invoiceId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al enviar reporte');
  }
});

exports.guideApproveReport = onCall({
  cors: true,
}, async (request) => {
  const { data, auth } = request;

  const isGuide = auth && auth.token.role === 'guide';
  const isManagerImpersonating = auth && auth.token.role === 'manager' && data.guideId;
  if (!isGuide && !isManagerImpersonating) {
    throw new HttpsError('unauthenticated', 'Debe estar autenticado como guía');
  }

  const guideId = isGuide ? auth.token.guideId : data.guideId;
  const db = getFirestore();

  if (!data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.guideId !== guideId) {
      throw new HttpsError('permission-denied', 'No autorizado');
    }

    if (invoice.status !== 'PENDING_GUIDE_APPROVAL') {
      throw new HttpsError('failed-precondition', 'El reporte no está pendiente de aprobación');
    }

    const now = new Date();
    const deadline = new Date(now.getTime() + (48 * 60 * 60 * 1000));

    await db.collection('guide_invoices').doc(data.invoiceId).update({
      status: 'WAITING_INVOICE_UPLOAD',
      guideApprovedAt: FieldValue.serverTimestamp(),
      uploadDeadline: deadline,
      updatedAt: FieldValue.serverTimestamp()
    });

    await sendEmail({
      to: invoice.guideEmail,
      subject: `Report approved - Upload your VERIFACTU invoice`,
      html: getEmailTemplate(`
        <h2>Report approved ✓</h2>
        <p>You approved the report for <strong>${invoice.month}</strong>.</p>
        <div class="alert">
          <strong>Important:</strong> You must upload your official VERIFACTU invoice
          within the next <strong>48 hours</strong> (before ${deadline.toLocaleString('en-GB')}).
        </div>
        <ol>
          <li>Generate your invoice in your certified software</li>
          <li>Make sure it includes a VERIFACTU QR code</li>
          <li>Upload the PDF in your invoices area</li>
        </ol>
        <a href="${APP_URL}/my-invoices.html" class="button">
          Upload Invoice
        </a>
      `)
    });

    logger.info('Reporte aprobado por guía', {
      invoiceId: data.invoiceId,
      guideId,
      uploadDeadline: deadline.toISOString()
    });

    return {
      success: true,
      uploadDeadline: deadline.toISOString()
    };
  } catch (error) {
    logger.error('Error aprobando reporte', {
      invoiceId: data.invoiceId,
      guideId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al aprobar reporte');
  }
});

exports.guideRejectReport = onCall({
  cors: true,
}, async (request) => {
  const { data, auth } = request;

  const isGuide = auth && auth.token.role === 'guide';
  const isManagerImpersonating = auth && auth.token.role === 'manager' && data.guideId;
  if (!isGuide && !isManagerImpersonating) {
    throw new HttpsError('unauthenticated', 'Debe estar autenticado como guía');
  }

  const guideId = isGuide ? auth.token.guideId : data.guideId;
  const db = getFirestore();

  if (!data.invoiceId || !data.comments) {
    throw new HttpsError('invalid-argument', 'invoiceId y comments requeridos');
  }

  if (data.comments.trim().length < 10) {
    throw new HttpsError('invalid-argument', 'Comentarios obligatorios (mínimo 10 caracteres)');
  }

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.guideId !== guideId) {
      throw new HttpsError('permission-denied', 'No autorizado');
    }

    if (invoice.status !== 'PENDING_GUIDE_APPROVAL') {
      throw new HttpsError('failed-precondition', 'Estado inválido');
    }

    await db.collection('guide_invoices').doc(data.invoiceId).update({
      status: 'REJECTED',
      rejectedAt: FieldValue.serverTimestamp(),
      rejectionComments: data.comments.trim(),
      updatedAt: FieldValue.serverTimestamp()
    });

    await sendEmail({
      to: MANAGER_EMAIL,
      subject: `Report rejected by guide: ${invoice.guideName}`,
      html: getEmailTemplate(`
        <h2>Report rejected</h2>
        <p><strong>Guide:</strong> ${invoice.guideName}</p>
        <p><strong>Month:</strong> ${invoice.month}</p>
        <p><strong>Reason:</strong></p>
        <blockquote style="background: #f5f5f5; padding: 15px; border-left: 4px solid #ef4444;">
          ${data.comments}
        </blockquote>
        <p>Please review and correct the report.</p>
        <a href="${APP_URL}/manager-invoices.html" class="button">
          View Dashboard
        </a>
      `)
    });

    logger.info('Reporte rechazado por guía', {
      invoiceId: data.invoiceId,
      guideId,
      comments: data.comments
    });

    return { success: true };
  } catch (error) {
    logger.error('Error rechazando reporte', {
      invoiceId: data.invoiceId,
      guideId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al rechazar reporte');
  }
});

exports.uploadOfficialInvoice = onCall({
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const { data, auth } = request;

  const isGuide = auth && auth.token.role === 'guide';
  const isManagerImpersonating = auth && auth.token.role === 'manager' && data.guideId;
  if (!isGuide && !isManagerImpersonating) {
    throw new HttpsError('unauthenticated', 'Debe estar autenticado como guía');
  }

  const guideId = isGuide ? auth.token.guideId : data.guideId;
  const db = getFirestore();

  if (!data.invoiceId || !data.pdfBase64) {
    throw new HttpsError('invalid-argument', 'Datos incompletos');
  }

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.guideId !== guideId) {
      throw new HttpsError('permission-denied', 'No autorizado');
    }

    const validStatuses = ['WAITING_INVOICE_UPLOAD', 'UPLOAD_OVERDUE'];
    if (!validStatuses.includes(invoice.status)) {
      throw new HttpsError('failed-precondition', 'No puedes subir factura en este estado');
    }

    const pdfSize = Buffer.from(data.pdfBase64, 'base64').length;
    if (pdfSize > 5 * 1024 * 1024) {
      throw new HttpsError('invalid-argument', 'PDF mayor a 5MB');
    }

    const invoiceNumber = data.invoiceNumber || `${invoice.guideName.replace(/\s+/g, '_')}_${invoice.month}`;

    logger.info('Subiendo factura a Drive', {
      invoiceId: data.invoiceId,
      invoiceNumber,
      pdfSize
    });

    const uploadResult = await uploadToGoogleDrive({
      guideId: invoice.guideId,
      guideName: invoice.guideName,
      month: invoice.month,
      invoiceNumber: invoiceNumber.replace('/', '-'),
      pdfBase64: data.pdfBase64
    });

    logger.info('Factura subida a Drive', uploadResult);

    const updateData = {
      status: 'PENDING_MANAGER_VERIFICATION',
      officialInvoicePdfUrl: uploadResult.fileId,
      officialInvoiceUploadedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };

    if (data.invoiceNumber) {
      updateData.officialInvoiceNumber = data.invoiceNumber;
    }

    await db.collection('guide_invoices').doc(data.invoiceId).update(updateData);

    try {
      await sendEmail({
        to: MANAGER_EMAIL,
        subject: `Invoice pending review: ${invoice.guideName} - ${invoice.month}`,
        html: getEmailTemplate(`
          <h2>New invoice pending review</h2>
          <p><strong>Guide:</strong> ${invoice.guideName}</p>
          ${data.invoiceNumber ? `<p><strong>Invoice:</strong> ${data.invoiceNumber}</p>` : ''}
          <p><strong>Month:</strong> ${invoice.month}</p>
          <p><strong>Total:</strong> ${invoice.totalSalary.toFixed(2)}€</p>
          <p>The invoice is available in Drive.</p>
          <a href="https://drive.google.com/file/d/${uploadResult.fileId}/view" class="button">View Invoice in Drive</a>
          <div class="alert">
            <p><strong>⚠️ Action required:</strong> Review the invoice and approve or reject it from the manager panel.</p>
          </div>
          <a href="${APP_URL}/manager-invoices.html" class="button">View Pending Invoices</a>
        `),
        attachments: [{
          content: data.pdfBase64,
          filename: `${invoice.guideName}_${invoice.month}_${invoiceNumber.replace('/', '-')}.pdf`,
          type: 'application/pdf',
          disposition: 'attachment'
        }]
      });
      logger.info('Notificación de factura subida enviada al manager');
    } catch (mailError) {
      logger.warn('Could not write the uploaded invoice notification to the demo inbox', {
        error: mailError.message
      });
    }

    logger.info('Factura subida y pendiente de revisión del manager', {
      invoiceId: data.invoiceId,
      guideId,
      invoiceNumber,
      driveFileId: uploadResult.fileId
    });

    return {
      success: true,
      message: 'Factura subida correctamente. Está pendiente de revisión del manager.'
    };
  } catch (error) {
    logger.error('Error subiendo factura oficial', {
      invoiceId: data.invoiceId,
      guideId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al subir factura');
  }
});

// Las facturas son privadas en Drive: guías y manager las reciben a través de esta función.
exports.getOfficialInvoicePdf = onCall({
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const { data, auth } = request;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Debe iniciar sesión');
  }

  const { role, guideId } = auth.token;
  const isManager = role === 'manager';
  const isGuide = role === 'guide' && Boolean(guideId);
  if (!isManager && !isGuide) {
    throw new HttpsError('permission-denied', 'No autorizado');
  }

  if (typeof data.invoiceId !== 'string' || !data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  const invoiceSnap = await getFirestore().collection('guide_invoices').doc(data.invoiceId).get();
  if (!invoiceSnap.exists) {
    throw new HttpsError('not-found', 'Factura no encontrada');
  }

  const invoice = invoiceSnap.data();
  if (!isManager && invoice.guideId !== guideId) {
    throw new HttpsError('permission-denied', 'No autorizado');
  }

  const fileId = extractDriveFileId(
    invoice.officialInvoicePdfUrl || invoice.invoiceFileUrl || invoice.pdfDriveId
  );
  if (!fileId) {
    throw new HttpsError('not-found', 'No hay PDF asociado a la factura');
  }

  try {
    const { base64, fileName } = await downloadFromGoogleDrive(fileId);
    return { base64, fileName };
  } catch (error) {
    logger.error('No se pudo descargar el PDF de la factura', {
      invoiceId: data.invoiceId,
      fileId,
      error: error.message
    });
    throw new HttpsError('internal', 'No se pudo descargar la factura');
  }
});

exports.managerApproveInvoice = onCall({
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }

  const db = getFirestore();

  if (!data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();
    const approvableStatuses = [
      'PENDING_MANAGER_VERIFICATION',
      'WAITING_INVOICE_UPLOAD',
      'UPLOAD_OVERDUE',
      'MANAGER_REVIEW',
      'PENDING_GUIDE_APPROVAL'
    ];
    const approvedWithoutInvoice = invoice.status === 'WAITING_INVOICE_UPLOAD' ||
      invoice.status === 'UPLOAD_OVERDUE' ||
      invoice.status === 'MANAGER_REVIEW' ||
      invoice.status === 'PENDING_GUIDE_APPROVAL';
    const approvedWithoutGuideSignoff = invoice.status === 'MANAGER_REVIEW' ||
      invoice.status === 'PENDING_GUIDE_APPROVAL';

    if (!approvableStatuses.includes(invoice.status)) {
      throw new HttpsError('failed-precondition', 'La factura no está pendiente de verificación');
    }

    await db.collection('guide_invoices').doc(data.invoiceId).update({
      status: 'APPROVED',
      approvedWithoutInvoice,
      approvedWithoutGuideSignoff,
      managerApprovedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    let accountingEmailSent = null; // null = no aplica (approvedWithoutInvoice)
    let accountingEmailError = null;

    if (!approvedWithoutInvoice) {
      // Email a contabilidad: crítico — trackeamos éxito/fallo en Firestore
      try {
        const rawRef = invoice.officialInvoicePdfUrl || invoice.invoiceFileUrl || invoice.pdfDriveId;
        const fileId = extractDriveFileId(rawRef);
        const driveUrl = fileId ? `https://drive.google.com/file/d/${fileId}/view` : null;

        if (!fileId) {
          logger.warn('Factura aprobada sin referencia de PDF válida en Drive', {
            invoiceId: data.invoiceId,
            guideId: invoice.guideId,
            status: invoice.status,
            officialInvoicePdfUrl: invoice.officialInvoicePdfUrl || null,
            invoiceFileUrl: invoice.invoiceFileUrl || null,
            pdfDriveId: invoice.pdfDriveId || null
          });
        }

        let accountingAttachments = [];
        if (fileId) {
          try {
            const pdfData = await downloadFromGoogleDrive(fileId);
            accountingAttachments = [{ content: pdfData.base64, filename: pdfData.fileName }];
          } catch (dlErr) {
            logger.error('No se pudo descargar PDF de Drive para adjuntar a contabilidad', {
              invoiceId: data.invoiceId,
              guideId: invoice.guideId,
              fileId,
              error: dlErr.message
            });
          }
        }

        await sendEmail({
          to: ACCOUNTING_EMAIL,
          subject: `Guide invoice ${invoice.guideName} - ${invoice.month}`,
          html: getEmailTemplate(`
            <h2>New approved guide invoice</h2>
            <p><strong>Guide:</strong> ${invoice.guideName}</p>
            <p><strong>DNI:</strong> ${invoice.guideDni}</p>
            ${invoice.officialInvoiceNumber ? `<p><strong>Invoice number:</strong> ${invoice.officialInvoiceNumber}</p>` : ''}
            <p><strong>Month:</strong> ${invoice.month}</p>
            <p><strong>Total services:</strong> ${invoice.totalSalary.toFixed(2)}€</p>
            <p>Review the invoice in Drive:</p>
            ${driveUrl ? `<a href="${driveUrl}" class="button">View Invoice in Drive</a>` : '<p>PDF unavailable</p>'}
          `),
          attachments: accountingAttachments
        });
        accountingEmailSent = true;
      } catch (accountingErr) {
        accountingEmailSent = false;
        accountingEmailError = accountingErr.message || String(accountingErr);
        logger.error('Email a contabilidad FALLÓ en managerApproveInvoice', {
          invoiceId: data.invoiceId,
          guideId: invoice.guideId,
          error: accountingEmailError
        });
      }

      // Email al guía: informativo, no crítico
      try {
        await sendEmail({
          to: invoice.guideEmail,
          subject: `Invoice ${invoice.month} approved ✓`,
          html: getEmailTemplate(`
              <h2>✅ Your invoice was approved</h2>
              <p>Your invoice for <strong>${invoice.month}</strong> was approved by the manager.</p>
              <p>The accounting team will process it shortly.</p>
            `)
        });
      } catch (guideEmailErr) {
        logger.warn('Email al guía falló en managerApproveInvoice', {
          invoiceId: data.invoiceId,
          error: guideEmailErr.message
        });
      }
    }

    if (accountingEmailSent !== null) {
      try {
        await db.collection('guide_invoices').doc(data.invoiceId).update({
          accountingEmailSent,
          accountingEmailError,
          accountingEmailLastAttempt: FieldValue.serverTimestamp()
        });
      } catch (persistErr) {
        logger.error('No se pudo persistir accountingEmailSent', {
          invoiceId: data.invoiceId,
          error: persistErr.message
        });
      }
    }

    logger.info('Aprobación procesada', {
      invoiceId: data.invoiceId,
      guideId: invoice.guideId,
      month: invoice.month,
      approvedWithoutInvoice,
      accountingEmailSent
    });

    return {
      success: true,
      accountingEmailSent,
      warning: accountingEmailSent === false
        ? 'Factura aprobada pero email a contabilidad falló. Usa el botón Reenviar a contabilidad.'
        : null
    };
  } catch (error) {
    logger.error('Error aprobando factura', {
      invoiceId: data.invoiceId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al aprobar factura');
  }
});

exports.managerRejectInvoice = onCall({
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }

  const db = getFirestore();

  if (!data.invoiceId || !data.comments) {
    throw new HttpsError('invalid-argument', 'invoiceId y comments requeridos');
  }

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();

    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Reporte no encontrado');
    }

    const invoice = invoiceSnap.data();

    if (invoice.status !== 'PENDING_MANAGER_VERIFICATION') {
      throw new HttpsError('failed-precondition', 'La factura no está pendiente de verificación');
    }

    if (invoice.officialInvoicePdfUrl) {
      try {
        logger.info('Eliminando factura rechazada de Drive', {
          fileId: invoice.officialInvoicePdfUrl,
          invoiceId: data.invoiceId
        });

        await deleteFromGoogleDrive(invoice.officialInvoicePdfUrl);

        logger.info('Factura eliminada de Drive correctamente', {
          fileId: invoice.officialInvoicePdfUrl
        });
      } catch (driveError) {
        logger.warn('No se pudo eliminar archivo de Drive, continuando con rechazo', {
          fileId: invoice.officialInvoicePdfUrl,
          error: driveError.message
        });
      }
    }

    await db.collection('guide_invoices').doc(data.invoiceId).update({
      status: 'REJECTED',
      officialInvoicePdfUrl: FieldValue.delete(),
      officialInvoiceNumber: FieldValue.delete(),
      officialInvoiceUploadedAt: FieldValue.delete(),
      managerRejectionComments: data.comments,
      managerRejectedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    try {
      await sendEmail({
        to: invoice.guideEmail,
        subject: `⚠️ Invoice ${invoice.month} rejected - Action required`,
        html: getEmailTemplate(`
          <h2>⚠️ Your invoice was rejected</h2>
          <p>Your invoice for <strong>${invoice.month}</strong> was rejected for the following reason:</p>
          <div class="alert">
            <p><strong>Reason for rejection:</strong></p>
            <p>${data.comments}</p>
          </div>
          <p>Please fix the issue and upload a new invoice.</p>
          <a href="${APP_URL}/my-invoices.html" class="button">Upload New Invoice</a>
        `)
      });
      logger.info('Notificación de rechazo enviada al guía');
    } catch (mailError) {
      logger.error('Error notificando rechazo al guía', { error: mailError.message });
      return {
        success: true,
        warning: 'Factura rechazada en sistema, pero falló el email de notificación al guía.'
      };
    }

    logger.info('Factura rechazada por manager', {
      invoiceId: data.invoiceId,
      guideId: invoice.guideId,
      month: invoice.month,
      comments: data.comments
    });

    return { success: true };
  } catch (error) {
    logger.error('Error rechazando factura', {
      invoiceId: data.invoiceId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Error al rechazar factura');
  }
});

exports.resendAccountingEmail = onCall({
  secrets: [appsScriptUrl, appsScriptKey]
}, async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'manager') {
    throw new HttpsError('permission-denied', 'Solo managers');
  }
  if (!data.invoiceId) {
    throw new HttpsError('invalid-argument', 'invoiceId requerido');
  }

  const db = getFirestore();

  try {
    const invoiceSnap = await db.collection('guide_invoices').doc(data.invoiceId).get();
    if (!invoiceSnap.exists) {
      throw new HttpsError('not-found', 'Factura no encontrada');
    }

    const invoice = invoiceSnap.data();

    if (invoice.status !== 'APPROVED') {
      throw new HttpsError('failed-precondition', 'La factura debe estar APPROVED');
    }
    if (invoice.approvedWithoutInvoice) {
      throw new HttpsError('failed-precondition', 'Esta factura se aprobó sin PDF; no aplica reenvío a contabilidad');
    }

    const rawRef = invoice.officialInvoicePdfUrl || invoice.invoiceFileUrl || invoice.pdfDriveId;
    const fileId = extractDriveFileId(rawRef);
    if (!fileId) {
      throw new HttpsError('failed-precondition', 'No hay PDF asociado a la factura');
    }

    let attachments = [];
    try {
      const pdfData = await downloadFromGoogleDrive(fileId);
      attachments = [{ content: pdfData.base64, filename: pdfData.fileName }];
    } catch (dlErr) {
      logger.error('No se pudo descargar PDF para reenvío', {
        invoiceId: data.invoiceId,
        fileId,
        error: dlErr.message
      });
      throw new HttpsError('internal', 'No se pudo descargar el PDF de Drive');
    }

    const driveUrl = `https://drive.google.com/file/d/${fileId}/view`;

    try {
      await sendEmail({
        to: ACCOUNTING_EMAIL,
        subject: `[Resend] Guide invoice ${invoice.guideName} - ${invoice.month}`,
        html: getEmailTemplate(`
          <h2>Resend: approved guide invoice</h2>
          <p><strong>Guide:</strong> ${invoice.guideName}</p>
          <p><strong>DNI:</strong> ${invoice.guideDni}</p>
          ${invoice.officialInvoiceNumber ? `<p><strong>Invoice number:</strong> ${invoice.officialInvoiceNumber}</p>` : ''}
          <p><strong>Month:</strong> ${invoice.month}</p>
          <p><strong>Total services:</strong> ${invoice.totalSalary.toFixed(2)}€</p>
          <p>Manually resent from the manager panel.</p>
          <a href="${driveUrl}" class="button">View Invoice in Drive</a>
        `),
        attachments
      });

      await db.collection('guide_invoices').doc(data.invoiceId).update({
        accountingEmailSent: true,
        accountingEmailError: null,
        accountingEmailLastAttempt: FieldValue.serverTimestamp(),
        accountingEmailResendCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp()
      });

      logger.info('Email a contabilidad reenviado', {
        invoiceId: data.invoiceId,
        guideId: invoice.guideId
      });

      return { success: true };
    } catch (mailErr) {
      await db.collection('guide_invoices').doc(data.invoiceId).update({
        accountingEmailSent: false,
        accountingEmailError: mailErr.message,
        accountingEmailLastAttempt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      logger.error('Reenvío a contabilidad falló', {
        invoiceId: data.invoiceId,
        error: mailErr.message
      });
      throw new HttpsError('internal', `Email a contabilidad falló: ${mailErr.message}`);
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error('Error en resendAccountingEmail', {
      invoiceId: data.invoiceId,
      error: error.message
    });
    throw new HttpsError('internal', 'Error al reenviar email');
  }
});

Object.defineProperty(module.exports, '__private', {
  enumerable: false,
  value: {
    generateGuideInvoicesForMonth,
    resolveTargetMonth,
    sendGuideInvoicesCriticalErrorEmail,
    sendGuideInvoicesNoDataEmail,
    uploadToGoogleDrive,
    downloadFromGoogleDrive,
    deleteFromGoogleDrive
  }
});
