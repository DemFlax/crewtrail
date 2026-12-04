const { onSchedule } = require('firebase-functions/v2/scheduler');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { APP_URL, MANAGER_EMAIL } = require('./shared');
const { sendEmail, getEmailTemplate } = require('./vendor-costs');

const appsScriptUrl = defineSecret('APPS_SCRIPT_URL');
const appsScriptKey = defineSecret('APPS_SCRIPT_API_KEY');

exports.checkUploadDeadlines = onSchedule({
  schedule: '0 9 * * *',
  timeZone: 'Europe/Madrid',
}, async () => {
  logger.info('Verificando deadlines de subida de facturas');

  try {
    const db = getFirestore();
    const now = new Date();

    const overdueSnap = await db.collection('guide_invoices')
      .where('status', '==', 'WAITING_INVOICE_UPLOAD')
      .where('uploadDeadline', '<', now)
      .get();

    if (overdueSnap.empty) {
      logger.info('No hay facturas con plazo vencido');
      return;
    }

    const batch = db.batch();
    const notifications = [];

    overdueSnap.docs.forEach((doc) => {
      const invoice = doc.data();

      batch.update(doc.ref, {
        status: 'UPLOAD_OVERDUE',
        updatedAt: FieldValue.serverTimestamp()
      });

      notifications.push({
        guideEmail: invoice.guideEmail,
        guideName: invoice.guideName,
        month: invoice.month,
        deadline: invoice.uploadDeadline.toDate()
      });
    });

    await batch.commit();

    if (notifications.length > 0) {
      const listHtml = notifications.map((notification) =>
        `<li><strong>${notification.guideName}</strong> - Month: ${notification.month}
            (overdue: ${notification.deadline.toLocaleString('en-GB')})</li>`
      ).join('');

      await sendEmail({
        to: MANAGER_EMAIL,
        subject: `${notifications.length} invoice(s) not uploaded - Deadline passed`,
        html: getEmailTemplate(`
          <h2>Invoices past their deadline</h2>
          <p>The following guides did not upload their invoice within 48 hours:</p>
          <ul>${listHtml}</ul>
          <p>Please contact them.</p>
        `)
      });
    }

    logger.info('Deadlines verificados', {
      overdueCount: notifications.length
    });
  } catch (error) {
    logger.error('Error verificando deadlines', {
      error: error.message,
      stack: error.stack
    });
    throw error;
  }
});

exports.checkMissingCosts = onSchedule({
  schedule: '0 9 * * *',
  timeZone: 'Europe/Madrid',
  secrets: [appsScriptUrl, appsScriptKey]
}, async () => {
  const DRY_RUN = false; // ENABLED REAL EMAILS
  const db = getFirestore();

  logger.info('>>> START checkMissingCosts', { dryRun: DRY_RUN });

  try {
    const today = new Date();
    const targetDateObj = new Date(today);
    targetDateObj.setDate(today.getDate() - 2);

    const targetDate = targetDateObj.toISOString().split('T')[0];
    logger.info(`Checking missing costs for date: ${targetDate}`);

    const appsScriptUrlValue = appsScriptUrl.value();
    if (!appsScriptUrlValue) {
      throw new Error('APPS_SCRIPT_URL not configured');
    }

    const toursResponse = await fetch(
      `${appsScriptUrlValue}?endpoint=getAssignedTours&startDate=${targetDate}&endDate=${targetDate}&apiKey=${appsScriptKey.value()}`
    );

    if (!toursResponse.ok) {
      throw new Error(`Apps Script Error: ${toursResponse.statusText}`);
    }

    const toursData = await toursResponse.json();
    const tours = toursData.assignments || [];

    logger.info(`Found ${tours.length} assigned tours for ${targetDate}`);

    const missingReports = [];
    const guideEmailToIdMap = {};

    for (const tour of tours) {
      if (!tour.guideEmail || tour.guideEmail.includes('tripadvisor') || tour.guideEmail.includes('viator')) {
        continue;
      }

      let guideId = guideEmailToIdMap[tour.guideEmail];
      if (!guideId) {
        const guideQuery = await db.collection('guides').where('email', '==', tour.guideEmail).limit(1).get();
        if (!guideQuery.empty) {
          guideId = guideQuery.docs[0].id;
          guideEmailToIdMap[tour.guideEmail] = guideId;
        } else {
          logger.warn(`Guide not found in DB for email: ${tour.guideEmail}`);
          continue;
        }
      }

      const costsQuery = await db.collection('vendor_costs')
        .where('fecha', '==', targetDate)
        .where('slot', '==', tour.slot)
        .where('guideId', '==', guideId)
        .limit(1)
        .get();

      if (costsQuery.empty) {
        logger.info(`MISSING COST: ${tour.guideName} - ${tour.tourName} (${tour.slot})`);
        missingReports.push({
          guideName: tour.guideName,
          guideEmail: tour.guideEmail,
          tourName: tour.tourName,
          date: targetDate,
          slot: tour.slot
        });
      }
    }

    logger.info(`Total missing reports: ${missingReports.length}`);

    if (missingReports.length > 0) {
      for (const report of missingReports) {
        if (DRY_RUN) {
          logger.info(`[DRY RUN] Would send email to ${report.guideEmail} for ${report.tourName}`);
          continue;
        }

        try {
          await sendEmail({
            to: report.guideEmail,
            subject: `⚠️ Missing cost records: ${report.tourName} (${report.date})`,
            html: getEmailTemplate(`
                        <h2>Reminder: missing cost records</h2>
                        <p>Hello <strong>${report.guideName}</strong>,</p>
                        <p>You have not recorded the costs and receipts for the following tour, which took place 48 hours ago:</p>
                        
                        <div class="alert">
                            <strong>📅 Date:</strong> ${report.date}<br>
                            <strong>⏰ Slot:</strong> ${report.slot}<br>
                            <strong>🚩 Tour:</strong> ${report.tourName}
                        </div>

                        <p>Please open the app and record the costs as soon as possible to avoid invoice delays.</p>
                        <p><a href="${APP_URL}" class="button">Open the app</a></p>
                    `)
          });
          logger.info(`Email sent to ${report.guideEmail}`);
        } catch (err) {
          logger.error(`Failed to send email to ${report.guideEmail}`, { error: err.message });
        }
      }
    }

    logger.info('<<< END checkMissingCosts');
  } catch (error) {
    logger.error('Error in checkMissingCosts', { error: error.message });
  }
});
