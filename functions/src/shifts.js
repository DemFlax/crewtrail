const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { defineSecret } = require('firebase-functions/params');
const { APP_URL, MANAGER_EMAIL, deleteQueryBatch } = require('./shared');
const vendorCosts = require('./vendor-costs');


function createShiftsModule(overrides = {}) {
  const moduleDeps = {
    onSchedule,
    onCall,
    HttpsError,
    logger,
    getFirestore,
    FieldValue,
    APP_URL,
    MANAGER_EMAIL,
    deleteQueryBatch,
    vendorCosts,
    ...overrides
  };

  const {
    onSchedule: scheduleFactory,
    onCall: callFactory,
    HttpsError: HttpsErrorCtor,
    logger: moduleLogger,
    getFirestore: getDb,
    FieldValue: FirestoreFieldValue,
    MANAGER_EMAIL: managerEmail,
    deleteQueryBatch: deleteQueryBatchHelper,
    vendorCosts: vendorCostsModule,
  } = moduleDeps;

  async function generateMonthShifts(guideId, year, month, defaultEstado = 'LIBRE') {
    const db = getDb();
    const slots = ['MAÑANA', 'T1', 'T2', 'T3'];
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const batch = db.batch();
    let created = 0;

    for (let day = 1; day <= daysInMonth; day++) {
      const fecha = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

      for (const slot of slots) {
        const docId = `${fecha}_${slot}`;
        const docRef = db.collection('guides').doc(guideId).collection('shifts').doc(docId);

        batch.set(docRef, {
          fecha,
          slot,
          estado: defaultEstado,
          createdAt: FirestoreFieldValue.serverTimestamp(),
          updatedAt: FirestoreFieldValue.serverTimestamp()
        });
        created++;
      }
    }

    await batch.commit();
    return created;
  }

  const sanitizeDefaultDisponibilidad = (v) => (v === 'NO_DISPONIBLE' ? 'NO_DISPONIBLE' : 'LIBRE');

  async function deleteMonthShifts(guideId, year, month) {
    const db = getDb();
    const startDate = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const endDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(new Date(year, month + 1, 0).getDate()).padStart(2, '0')}`;

    const shiftsRef = db.collection('guides').doc(guideId).collection('shifts');
    const query = shiftsRef
      .where('fecha', '>=', startDate)
      .where('fecha', '<=', endDate)
      .limit(500);

    return new Promise((resolve, reject) => {
      deleteQueryBatchHelper(db, query, resolve, reject);
    });
  }

  const deleteShiftAssignment = callFactory(async (request) => {
    const { guideId, fecha, turno } = request.data;
    const { auth } = request;

    if (!auth || auth.token.role !== 'manager') {
      throw new HttpsErrorCtor('permission-denied', 'Solo los managers pueden eliminar asignaciones.');
    }

    if (!guideId || !fecha || !turno) {
      throw new HttpsErrorCtor('invalid-argument', 'guideId, fecha y turno son obligatorios');
    }

    const db = getDb();
    const slots = turno === 'MAÑANA' ? ['MAÑANA'] : ['T1', 'T2', 'T3'];

    try {
      await db.runTransaction(async transaction => {
        const refs = slots.map(slot => db.collection('guides').doc(guideId).collection('shifts').doc(`${fecha}_${slot}`));
        const snapshots = await transaction.getAll(...refs);
        if (snapshots.some(snapshot => snapshot.exists && snapshot.data().groupTour)) {
          throw new HttpsErrorCtor('failed-precondition', 'Gestiona este grupo desde Asignaciones para mantener el reparto de pax.');
        }
        for (const shiftRef of refs) {
          transaction.update(shiftRef, {
            estado: 'LIBRE', eventId: FirestoreFieldValue.delete(),
            tourName: FirestoreFieldValue.delete(), startTime: FirestoreFieldValue.delete(),
            groupTour: FirestoreFieldValue.delete(), groupPax: FirestoreFieldValue.delete(),
            groupTotalPax: FirestoreFieldValue.delete(), updatedAt: FirestoreFieldValue.serverTimestamp()
          });
        }
      });

      moduleLogger.info('Asignación eliminada', { guideId, fecha, turno, slots });

      return {
        success: true,
        message: `${slots.length} shift(s) liberado(s) correctamente`,
        slots
      };
    } catch (error) {
      if (error instanceof HttpsErrorCtor) throw error;
      moduleLogger.error('Error deleteShiftAssignment', { error: error.message, guideId, fecha, turno });
      throw new HttpsErrorCtor('internal', `Error: ${error.message}`);
    }
  });

  const generateShifts = callFactory(async (request) => {
    const { guideId, year, month } = request.data;
    const { auth } = request;

    if (!auth || auth.token.role !== 'manager') {
      throw new HttpsErrorCtor('permission-denied', 'Solo los managers pueden generar turnos.');
    }

    if (!guideId || year === undefined || month === undefined) {
      throw new HttpsErrorCtor('invalid-argument', 'guideId, year y month son obligatorios');
    }

    try {
      const created = await generateMonthShifts(guideId, year, month);
      moduleLogger.info('Shifts generados', { guideId, year, month, created });

      return {
        success: true,
        message: `${created} shifts creados para ${year}-${String(month + 1).padStart(2, '0')}`,
        created
      };
    } catch (error) {
      moduleLogger.error('Error generateShifts', { error: error.message, guideId, year, month });
      throw new HttpsErrorCtor('internal', `Error: ${error.message}`);
    }
  });

  const deleteShifts = callFactory(async (request) => {
    const { guideId, year, month } = request.data;
    const { auth } = request;

    if (!auth || auth.token.role !== 'manager') {
      throw new HttpsErrorCtor('permission-denied', 'Solo los managers pueden eliminar turnos.');
    }

    if (!guideId || year === undefined || month === undefined) {
      throw new HttpsErrorCtor('invalid-argument', 'guideId, year y month son obligatorios');
    }

    try {
      await deleteMonthShifts(guideId, year, month);
      moduleLogger.info('Shifts eliminados', { guideId, year, month });

      return {
        success: true,
        message: `Shifts eliminados para ${year}-${String(month + 1).padStart(2, '0')}`
      };
    } catch (error) {
      moduleLogger.error('Error deleteShifts', { error: error.message, guideId, year, month });
      throw new HttpsErrorCtor('internal', `Error: ${error.message}`);
    }
  });

  const generateMonthlyShifts = scheduleFactory({
    schedule: '0 2 1 * *',
    timeZone: 'UTC',
    region: 'us-central1',
  }, async () => {
    moduleLogger.info('=== 🔄 generateMonthlyShifts TRIGGERED ===');
    let monthStr = 'desconocido';
    let totalGuidesActive = 0;
    let totalCreated = 0;
    let guidesProcessed = 0;
    let guidesSkipped = 0;
    const errors = [];

    try {
      const db = getDb();
      const now = new Date();

      const targetDate = new Date(now.getFullYear(), now.getMonth() + 2, 1);
      const targetYear = targetDate.getFullYear();
      const targetMonth = targetDate.getMonth();
      monthStr = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}`;

      moduleLogger.info('📅 Mes objetivo calculado', {
        currentMonth: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
        targetMonth: monthStr,
        targetYear,
        targetMonthNumber: targetMonth + 1
      });

      const guidesSnapshot = await db.collection('guides')
        .where('estado', '==', 'activo')
        .get();

      if (guidesSnapshot.empty) {
        moduleLogger.warn('⚠️ No hay guías activos - finalizando proceso');
        try {
          await vendorCostsModule.sendEmail({
            to: managerEmail,
            subject: `ℹ️ Shift generation ${monthStr} - No active guides`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>Monthly shift generation</h2>
                <p>There are no active guides. No shifts were generated for <strong>${monthStr}</strong>.</p>
              </div>
            `
          });
        } catch (mailError) {
          moduleLogger.error('Error enviando notificación de sin guías activos al manager', {
            error: mailError.message
          });
        }
        return;
      }

      totalGuidesActive = guidesSnapshot.size;
      moduleLogger.info(`👥 Guías activos encontrados: ${guidesSnapshot.size}`);

      for (const guideDoc of guidesSnapshot.docs) {
        const guideId = guideDoc.id;
        const guideData = guideDoc.data();
        const guideName = guideData.nombre;
        const defaultEstado = sanitizeDefaultDisponibilidad(guideData.defaultDisponibilidad);

        try {
          const startDate = `${monthStr}-01`;
          const endDate = `${monthStr}-${String(new Date(targetYear, targetMonth + 1, 0).getDate()).padStart(2, '0')}`;

          const existingShifts = await db.collection('guides')
            .doc(guideId)
            .collection('shifts')
            .where('fecha', '>=', startDate)
            .where('fecha', '<=', endDate)
            .limit(1)
            .get();

          if (!existingShifts.empty) {
            moduleLogger.info('ℹ️ Mes ya existe - omitiendo', { guideId, guideName, monthStr });
            guidesSkipped++;
            continue;
          }

          const created = await generateMonthShifts(guideId, targetYear, targetMonth, defaultEstado);
          totalCreated += created;
          guidesProcessed++;

          moduleLogger.info('✅ Shifts generados', {
            guideId,
            guideName,
            monthStr,
            shifts: created
          });
        } catch (error) {
          moduleLogger.error('❌ Error generando shifts para guía', {
            guideId,
            guideName,
            error: error.message,
            stack: error.stack
          });

          errors.push({
            guideId,
            guideName,
            error: error.message
          });
        }
      }

      if (guidesProcessed === 0 && errors.length === 0) {
        moduleLogger.info('ℹ️ Todos los guías ya tenían turnos generados', {
          monthStr,
          totalGuidesActive,
          guidesSkipped
        });
        return;
      }

      moduleLogger.info('✅ generateMonthlyShifts completado', {
        month: monthStr,
        totalGuidesActive,
        guidesProcessed,
        guidesSkipped,
        totalCreated,
        errors: errors.length
      });

      let subject = `✅ Shift generation ${monthStr} completed`;
      if (errors.length > 0) {
        subject = `⚠️ Shift generation ${monthStr} completed with errors`;
      }

      try {
        const ok = await vendorCostsModule.sendEmail({
          to: managerEmail,
          subject,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto;">
              <h2 style="color: ${errors.length > 0 ? '#f59e0b' : '#10b981'};">
                ${errors.length > 0 ? '⚠️' : '✅'} Monthly shift generation
              </h2>
              <p><strong>Generated month:</strong> ${monthStr}</p>
              <ul>
                <li>Active guides checked: ${totalGuidesActive}</li>
                <li>Guides processed: ${guidesProcessed}</li>
                <li>Guides skipped (shifts already existed): ${guidesSkipped}</li>
                <li>Shifts created: ${totalCreated}</li>
                <li>Errors: ${errors.length}</li>
              </ul>
              ${errors.length > 0 ? `
                <h3>Errors</h3>
                <ul>
                  ${errors.map((err) => `<li>${err.guideName || err.guideId}: ${err.error}</li>`).join('')}
                </ul>
              ` : '<p>Process completed without errors.</p>'}
            </div>
          `
        });

        if (!ok) {
          moduleLogger.warn('⚠️ Could not write the message to the demo inbox');
        }
      } catch (emailError) {
        moduleLogger.error('❌ Error writing message to the demo inbox', {
          error: emailError.message
        });
      }
    } catch (error) {
      moduleLogger.error('❌ Error en generateMonthlyShifts', {
        error: error.message,
        stack: error.stack
      });

      try {
        await vendorCostsModule.sendEmail({
          to: managerEmail,
          subject: `❌ Critical error generating shifts ${monthStr}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 700px; margin: 0 auto;">
              <h2 style="color: #dc2626;">❌ Critical error in monthly shift generation</h2>
              <p><strong>Target month:</strong> ${monthStr}</p>
              <p><strong>Error:</strong> ${error.message}</p>
              <ul>
                <li>Guides processed before failure: ${guidesProcessed}</li>
                <li>Partial errors recorded: ${errors.length}</li>
              </ul>
            </div>
          `
        });
      } catch (mailError) {
        moduleLogger.error('❌ Error enviando email de error crítico al manager', {
          error: mailError.message
        });
      }
    }
  });

  return {
    generateMonthlyShifts,
    deleteShiftAssignment,
    generateShifts,
    deleteShifts,
    generateMonthShifts,
    sanitizeDefaultDisponibilidad
  };
}

module.exports = {
  ...createShiftsModule(),
  createShiftsModule
};
