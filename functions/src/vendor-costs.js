// =========================================
// VENDOR COSTS MODULE - VERIFACTU REDESIGN
// =========================================
// Version: 2.4 (Adjunto PDF en email a contabilidad al aprobar factura)
// Date: 2026-03-04
// Changes:
// - Nueva arquitectura de generación de reportes:
//   * generateGuideInvoicesForMonth(targetMonthDate, options)
//   * Cron generateGuideInvoices: día 1 a las 00:05 UTC, mes anterior
//   * manualGenerateGuideInvoices: onCall, solo managers
// - Evita duplicados usando invoiceId fijo: REPORT_<guideId>_<YYYY-MM>
// - Email-resumen al manager con resultados y errores
// - NUEVO: deduplicación de vendor_costs por shiftId al generar reportes
// =========================================

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { findSalaryRange } = require('./salary-range');
const { logger } = require('firebase-functions');
const functions = require('firebase-functions/v1');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getBrand } = require('./brand');

const { sendDemoMail } = require('./demo-mail');

function validateAppendVendorsPayload(vendors, HttpsErrorImpl = HttpsError) {
  if (!Array.isArray(vendors) || vendors.length === 0) {
    throw new HttpsErrorImpl('invalid-argument', 'vendors must be a non-empty array');
  }

  return vendors.map((vendor, index) => {
    if (!vendor || typeof vendor !== 'object' || Array.isArray(vendor)) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}] must be an object`);
    }

    const vendorId = String(vendor.vendorId || '').trim();
    const vendorName = String(vendor.vendorName || '').trim();
    const ticketUrl = String(vendor.ticketUrl || '').trim();
    const driveFileId = String(vendor.driveFileId || '').trim();
    const importe = vendor.importe;

    if (!vendorId) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}].vendorId is required`);
    }
    if (!vendorName) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}].vendorName is required`);
    }
    if (!ticketUrl) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}].ticketUrl is required`);
    }
    if (!driveFileId) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}].driveFileId is required`);
    }
    if (typeof importe !== 'number' || !Number.isFinite(importe) || importe <= 0) {
      throw new HttpsErrorImpl('invalid-argument', `vendors[${index}].importe must be a number greater than 0`);
    }

    return {
      vendorId,
      vendorName,
      importe,
      ticketUrl,
      driveFileId
    };
  });
}

function createVendorCostsModule(overrides = {}) {
  const functionsV1 = overrides.functions || functions;
  const HttpsErrorImpl = overrides.HttpsError || HttpsError;
  const loggerImpl = overrides.logger || logger;
  const getFirestoreImpl = overrides.getFirestore || getFirestore;
  const FieldValueImpl = overrides.FieldValue || FieldValue;

  return {
    appendVendorCosts: functionsV1.runWith({}).https.onCall(async (data, context) => {
      const auth = context.auth;

      if (!auth) {
        throw new HttpsErrorImpl('unauthenticated', 'Must be authenticated');
      }

      const role = auth.token.role;
      if (role !== 'guide' && role !== 'manager') {
        throw new HttpsErrorImpl('unauthenticated', 'Must be authenticated');
      }

      const db = getFirestoreImpl();
      let guideId = auth.token.guideId || null;

      if (!guideId && role === 'manager') {
        const managerGuideId = String(data.guideId || '').trim();
        if (managerGuideId) {
          const guideSnap = await db.collection('guides').doc(managerGuideId).get();
          if (!guideSnap.exists) {
            throw new HttpsErrorImpl('not-found', `Guide not found for guideId: ${managerGuideId}`);
          }
          guideId = managerGuideId;
        }
      }

      if (!guideId) {
        throw new HttpsErrorImpl('unauthenticated', 'Must be authenticated');
      }

      const existingDocId = String(data?.existingDocId || '').trim();
      if (!existingDocId) {
        throw new HttpsErrorImpl('invalid-argument', 'existingDocId is required');
      }

      const newVendors = validateAppendVendorsPayload(data?.vendors, HttpsErrorImpl);
      const vendorCostRef = db.collection('vendor_costs').doc(existingDocId);

      try {
        const vendorCostSnap = await vendorCostRef.get();
        if (!vendorCostSnap.exists) {
          throw new HttpsErrorImpl('not-found', 'Vendor cost document not found');
        }

        const existingData = vendorCostSnap.data() || {};
        if (existingData.guideId !== guideId) {
          throw new HttpsErrorImpl('permission-denied', 'Cannot update another guide\'s vendor costs');
        }

        if (existingData.editedByManager === true) {
          throw new HttpsErrorImpl('failed-precondition', 'Vendor cost locked by manager');
        }

        const editHistory = Array.isArray(existingData.editHistory) ? existingData.editHistory : [];
        if (editHistory.length > 0) {
          throw new HttpsErrorImpl('failed-precondition', 'Vendor cost already has edit history');
        }

        const existingVendors = Array.isArray(existingData.vendors) ? existingData.vendors : [];
        const mergedVendors = [...existingVendors, ...newVendors];

        if (mergedVendors.length > 20) {
          throw new HttpsErrorImpl('invalid-argument', 'Merged vendors cannot exceed 20 items');
        }

        const totalVendors = Number(
          mergedVendors.reduce((sum, vendor) => sum + vendor.importe, 0).toFixed(2)
        );

        await vendorCostRef.update({
          vendors: mergedVendors,
          totalVendors,
          updatedAt: FieldValueImpl.serverTimestamp()
        });

        return {
          success: true,
          existingDocId,
          totalVendors,
          vendorsCount: mergedVendors.length
        };
      } catch (error) {
        loggerImpl.error('Error appending vendor costs', {
          existingDocId,
          guideId,
          error: error.message
        });

        if (error instanceof HttpsErrorImpl) {
          throw error;
        }

        throw new HttpsErrorImpl('internal', 'Failed to append vendor costs');
      }
    })
  };
}

exports.createVendorCostsModule = createVendorCostsModule;
exports.appendVendorCosts = createVendorCostsModule().appendVendorCosts;

// =========================================
// HELPER: Calculate Salary (SIN IVA)
// =========================================
async function calculateSalary(numPax) {
  const db = getFirestore();

  try {
    const tableSnap = await db.collection('config').doc('salary_table').get();

    if (!tableSnap.exists) {
      throw new Error('Salary table not configured');
    }

    const table = tableSnap.data();
    const range = findSalaryRange(table.ranges, numPax);

    if (!range) {
      throw new Error(`No salary range found for ${numPax} pax`);
    }

    // AHORA SIEMPRE NETO (sin IVA)
    return range.pagoNeto;
  } catch (error) {
    logger.error('Error calculating salary', { numPax, error: error.message });
    throw error;
  }
}

exports.calculateSalary = calculateSalary;

// Demo inbox adapter for the existing notification flows.
async function sendEmail({ to, subject, text = '', html = '', source = 'functions' }, db) {
  try {
    await sendDemoMail(db || getFirestore(), { to, subject, text, html, source });
    return true;
  } catch (error) {
    logger.error('Could not write demo inbox message', { to, subject, error: error.message });
    return false;
  }
}
exports.sendEmail = sendEmail;

function getEmailTemplate(content) {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <style>
        body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
        .container { max-width: 600px; margin: 0 auto; padding: 20px; }
        .header { background: #3b82f6; color: white; padding: 20px; text-align: center; }
        .content { padding: 20px; background: #f9fafb; }
        .button {
          display: inline-block;
          padding: 12px 24px;
          background: #3b82f6;
          color: white;
          text-decoration: none;
          border-radius: 4px;
          margin: 10px 0;
        }
        .footer { text-align: center; color: #999; font-size: 12px; padding: 20px; }
        .alert { background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px; margin: 10px 0; }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <h1>${getBrand().name}</h1>
        </div>
        <div class="content">
          ${content}
        </div>
        <div class="footer">
          <p>${getBrand().name}</p>
        </div>
      </div>
    </body>
    </html>
  `;
}
exports.getEmailTemplate = getEmailTemplate;

// =========================================
// FUNCTION: registerVendorCost (UNCHANGED lógica)
// =========================================
exports.registerVendorCost = onCall(async (request) => {
  const { data, auth } = request;

  if (!auth || auth.token.role !== 'guide') {
    throw new HttpsError('unauthenticated', 'Must be authenticated guide');
  }

  const guideId = auth.token.guideId;
  const db = getFirestore();

  if (!data.shiftId || !data.numPax || !Array.isArray(data.vendors) || data.vendors.length === 0) {
    throw new HttpsError('invalid-argument', 'Missing required fields');
  }

  if (!Number.isInteger(data.numPax) || data.numPax < 1 || data.numPax > 99) {
    throw new HttpsError('invalid-argument', 'numPax must be a whole number between 1 and 99');
  }

  try {
    const shiftSnap = await db
      .collection('guides')
      .doc(guideId)
      .collection('shifts')
      .doc(data.shiftId)
      .get();

    if (!shiftSnap.exists) {
      throw new HttpsError('not-found', 'Shift not found');
    }

    const shift = shiftSnap.data();

    if (shift.estado !== 'ASIGNADO') {
      throw new HttpsError('failed-precondition', 'Shift not assigned');
    }
    if (shift.groupTour && data.numPax !== shift.groupPax) {
      throw new HttpsError('failed-precondition', 'Los pax deben coincidir con tu subgrupo asignado. Contacta con el manager.');
    }

    const shiftDate = new Date(shift.fecha);
    const today = new Date();
    const diffDays = Math.floor((today - shiftDate) / (1000 * 60 * 60 * 24));

    if (diffDays > 7) {
      throw new HttpsError('failed-precondition', 'Cannot register vendor costs older than 7 days');
    }

    const existingSnap = await db
      .collection('vendor_costs')
      .where('shiftId', '==', data.shiftId)
      .where('guideId', '==', guideId)
      .limit(1)
      .get();

    if (!existingSnap.empty) {
      throw new HttpsError('already-exists', 'Vendor cost already registered for this shift');
    }

    const vendorIds = data.vendors.map(v => v.vendorId);
    const vendorsSnap = await db
      .collection('vendors')
      .where('__name__', 'in', vendorIds)
      .get();

    if (vendorsSnap.size !== vendorIds.length) {
      throw new HttpsError('not-found', 'One or more vendors not found');
    }

    const inactiveVendor = vendorsSnap.docs.find(doc => doc.data().estado !== 'activo');
    if (inactiveVendor) {
      throw new HttpsError('failed-precondition', `Vendor ${inactiveVendor.data().nombre} is inactive`);
    }

    const guideSnap = await db.collection('guides').doc(guideId).get();
    const guide = guideSnap.data();

    const salarioCalculado = await calculateSalary(data.numPax);
    const totalVendors = data.vendors.reduce((sum, v) => sum + v.importe, 0);

    const vendorCostRef = await db.collection('vendor_costs').add({
      shiftId: data.shiftId,
      guideId,
      guideName: guide.nombre,
      fecha: shift.fecha,
      slot: shift.slot,
      tourDescription: data.tourDescription || 'Tour sin descripción',
      numPax: data.numPax,
      vendors: data.vendors.map((v, idx) => ({
        vendorId: v.vendorId,
        vendorName: vendorsSnap.docs[idx].data().nombre,
        importe: v.importe,
        driveFileId: null
      })),
      totalVendors,
      salarioCalculado,
      editedByManager: false,
      editHistory: [],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    logger.info('Vendor cost registered', {
      vendorCostId: vendorCostRef.id,
      guideId,
      shiftId: data.shiftId,
      numPax: data.numPax,
      salarioCalculado
    });

    return {
      success: true,
      vendorCostId: vendorCostRef.id,
      salarioCalculado
    };

  } catch (error) {
    logger.error('Error registering vendor cost', {
      guideId,
      shiftId: data.shiftId,
      error: error.message
    });

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError('internal', 'Failed to register vendor cost');
  }
});

// =========================================
// FUNCTION: calculateSalaryPreview (UNCHANGED)
// =========================================
exports.calculateSalaryPreview = onCall(async (request) => {
  const { data, auth } = request;

  if (!auth) {
    throw new HttpsError('unauthenticated', 'Must be authenticated');
  }

  if (!Number.isInteger(data.numPax) || data.numPax < 1 || data.numPax > 99) {
    throw new HttpsError('invalid-argument', 'numPax must be a whole number between 1 and 99');
  }

  try {
    const salario = await calculateSalary(data.numPax);

    return {
      salario,
      numPax: data.numPax
    };
  } catch (error) {
    logger.error('Error calculating salary preview', {
      numPax: data.numPax,
      error: error.message
    });
    throw new HttpsError('internal', 'Failed to calculate salary');
  }
});



