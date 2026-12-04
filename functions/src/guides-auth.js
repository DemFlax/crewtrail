const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onTaskDispatched } = require('firebase-functions/v2/tasks');
const { logger } = require('firebase-functions');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getFunctions } = require('firebase-admin/functions');
const { APP_URL, MANAGER_EMAIL } = require('./shared');
const { generateMonthShifts, sanitizeDefaultDisponibilidad } = require('./shifts');
const vendorCosts = require('./vendor-costs');
const { getBrand } = require('./brand');


function createGuidesAuthModule(overrides = {}) {
  const moduleDeps = {
    onDocumentCreated,
    onDocumentUpdated,
    onCall,
    onRequest,
    HttpsError,
    onTaskDispatched,
    logger,
    getFirestore,
    FieldValue,
    getAuth,
    getFunctions,
    APP_URL,
    MANAGER_EMAIL,
    generateMonthShifts,
    sanitizeDefaultDisponibilidad,
    vendorCosts,
    ...overrides
  };

  const {
    onDocumentCreated: onDocCreated,
    onDocumentUpdated: onDocUpdated,
    onCall: callFactory,
    onRequest: requestFactory,
    HttpsError: HttpsErrorCtor,
    onTaskDispatched: taskFactory,
    logger: moduleLogger,
    getFirestore: getDb,
    FieldValue: FirestoreFieldValue,
    getAuth: getAdminAuth,
    getFunctions: getAdminFunctions,
    APP_URL: appUrl,
    MANAGER_EMAIL: managerEmail,
    generateMonthShifts: generateMonthShiftsHelper,
    sanitizeDefaultDisponibilidad: sanitizeDefaultDisponibilidadHelper,
    vendorCosts: vendorCostsModule,
  } = moduleDeps;

  function buildGuideInvitationEmailPayload({ email, nombre, directLink }) {
    return {
      to: email,
      subject: `Invitation - ${getBrand().name}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333;">Welcome to ${getBrand().name}</h2>
          <p>Hello ${nombre || ''},</p>
          <p>You have been invited to join the tour guide team.</p>
          <p>To complete your registration, set your password using the button below:</p>
          <div style="margin: 20px 0;">
            <a href="${directLink}" style="background-color: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">
              Set Password
            </a>
          </div>
          <p>Or copy and paste this link into your browser:</p>
          <p style="word-break: break-all; color: #666; background: #f5f5f5; padding: 10px; border-radius: 4px;">${directLink}</p>

          <div style="background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px; margin: 20px 0; border-radius: 4px;">
            <p style="margin: 0; color: #92400e; font-weight: bold;">⏰ This link expires in 1 hour</p>
            <p style="margin: 8px 0 0 0; color: #92400e; font-size: 14px;">
              If the link expires, you can request a new one from the password setup page by entering your email.
            </p>
          </div>

          <hr style="border: 1px solid #eee; margin: 20px 0;">
          <p style="color: #999; font-size: 12px;">${getBrand().name}</p>
        </div>
      `
    };
  }

  async function generateGuideInvitationEmail(email, nombre) {
    const firebaseLink = await getAdminAuth().generatePasswordResetLink(email);
    const urlObj = new URL(firebaseLink);
    const oobCode = urlObj.searchParams.get('oobCode');
    const hostingUrl = process.env.HOSTING_URL || appUrl;
    const directLink = `${hostingUrl}/set-password.html?mode=resetPassword&oobCode=${oobCode}`;

    return {
      oobCode,
      directLink,
      emailPayload: buildGuideInvitationEmailPayload({ email, nombre, directLink })
    };
  }

  const onCreateGuide = onDocCreated({
    document: 'guides/{guideId}',
  }, async (event) => {
    const snap = event.data;
    const guide = snap.data();
    const guideId = event.params.guideId;

    if (guide.seedDemo === true) {
      moduleLogger.info('onCreateGuide: seeded demo guide, nothing to do', { guideId });
      return;
    }

    const defaultEstado = sanitizeDefaultDisponibilidadHelper(guide.defaultDisponibilidad);
    const db = getDb();
    const guideRef = snap.ref;
    let createdAuthUid = null;

    try {
      const userRecord = await getAdminAuth().createUser({
        email: guide.email,
        emailVerified: false,
        disabled: false
      });
      createdAuthUid = userRecord.uid;

      moduleLogger.info('✅ Usuario Auth creado', { uid: userRecord.uid, email: guide.email });

      await getAdminAuth().setCustomUserClaims(userRecord.uid, {
        role: 'guide',
        guideId: guideId
      });

      await guideRef.update({
        uid: userRecord.uid,
        updatedAt: FirestoreFieldValue.serverTimestamp()
      });

      const { oobCode, directLink, emailPayload } = await generateGuideInvitationEmail(guide.email, guide.nombre);

      moduleLogger.info('🔗 Link generado', { email: guide.email, oobCode: oobCode.substring(0, 10) + '...' });

      const emailSent = await vendorCostsModule.sendEmail(emailPayload);

      if (emailSent) {
        moduleLogger.info('📧 Message written to the demo inbox', { email: guide.email });

        await db.collection('notifications').add({
          guiaId: guideId,
          tipo: 'INVITACION',
          emailTo: guide.email,
          invitationLink: directLink,
          status: 'sent',
          createdAt: FirestoreFieldValue.serverTimestamp()
        });
      } else {
        try {
          const queue = getAdminFunctions().taskQueue('locations/us-central1/functions/retryGuideInvitation');
          await queue.enqueue(
            {
              guideId,
              email: guide.email,
              nombre: guide.nombre || ''
            },
            {
              scheduleDelaySeconds: 300,
              dispatchDeadlineSeconds: 600
            }
          );

          await guideRef.update({
            emailPending: true,
            emailFailed: FirestoreFieldValue.delete(),
            updatedAt: FirestoreFieldValue.serverTimestamp()
          });
          console.warn(`Email failed for ${guide.email}, retry enqueued in 5 min`);
        } catch (enqueueError) {
          await guideRef.update({
            emailPending: FirestoreFieldValue.delete(),
            emailFailed: true,
            updatedAt: FirestoreFieldValue.serverTimestamp()
          });
          console.error(`Email failed AND retry enqueue failed for ${guide.email}:`, enqueueError);
        }
      }

      moduleLogger.info('🔄 Iniciando generación de turnos para nuevo guía', { guideId });

      const today = new Date();
      let totalCreated = 0;

      for (let monthOffset = 0; monthOffset < 3; monthOffset++) {
        const targetDate = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
        const year = targetDate.getFullYear();
        const month = targetDate.getMonth();

        const created = await generateMonthShiftsHelper(guideId, year, month, defaultEstado);
        totalCreated += created;

        moduleLogger.info(`📅 Mes ${monthOffset + 1}/3 generado`, {
          guideId,
          year,
          month: month + 1,
          shifts: created
        });
      }

      moduleLogger.info('✅ Turnos generados exitosamente', {
        guideId,
        email: guide.email,
        totalShifts: totalCreated
      });

    } catch (error) {
      moduleLogger.error('❌ Error onCreateGuide', { error: error.message, stack: error.stack, guideId });
      let currentGuideUid = null;

      try {
        const currentGuideSnap = await guideRef.get();
        if (currentGuideSnap.exists) {
          const currentGuideData = currentGuideSnap.data() || {};
          currentGuideUid = currentGuideData.uid || null;
        }
      } catch (readError) {
        moduleLogger.warn('⚠️ No se pudo leer guides/{guideId} para compensación onCreateGuide', {
          guideId,
          error: readError.message
        });
      }

      const uidToDelete = currentGuideUid || createdAuthUid || null;

      if (uidToDelete) {
        try {
          await getAdminAuth().deleteUser(uidToDelete);
        } catch (deleteAuthError) {
          moduleLogger.warn('⚠️ No se pudo eliminar el usuario Auth durante compensación onCreateGuide', {
            guideId,
            uid: uidToDelete,
            error: deleteAuthError.message
          });
        }
      }

      try {
        await guideRef.delete();
      } catch (deleteGuideError) {
        moduleLogger.warn('⚠️ No se pudo eliminar guides/{guideId} durante compensación onCreateGuide', {
          guideId,
          error: deleteGuideError.message
        });
      }

      try {
        const managerEmailSent = await vendorCostsModule.sendEmail({
          to: managerEmail,
          subject: `⚠️ Error creating guide - ${guide.email || guideId}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #dc2626;">⚠️ Error creating guide</h2>
              <p>Creating the guide with email <strong>${guide.email || 'unknown'}</strong> failed.</p>
              <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:12px;">
                <strong>Guide ID:</strong> ${guideId}<br>
                <strong>Email:</strong> ${guide.email || 'unknown'}<br>
                <strong>Deleted Auth UID:</strong> ${uidToDelete || 'not created'}<br>
                <strong>Error:</strong> ${error.message || 'Unknown'}
              </div>
              <p style="margin-top:16px;">The record was cleaned up automatically. Retry creating the guide from the manager panel.</p>
            </div>
          `
        });

        if (!managerEmailSent) {
          moduleLogger.warn('⚠️ No se pudo enviar email al manager tras compensación onCreateGuide', {
            guideId,
            email: guide.email || null
          });
        }
      } catch (managerEmailError) {
        moduleLogger.warn('⚠️ Error enviando email al manager tras compensación onCreateGuide', {
          guideId,
          error: managerEmailError.message
        });
      }

      await getDb().collection('notifications').add({
        guiaId: guideId,
        tipo: 'INVITACION',
        emailTo: guide.email,
        status: 'failed',
        errorMessage: error.message,
        createdAt: FirestoreFieldValue.serverTimestamp()
      });
    }
  });

  const onUpdateGuide = onDocUpdated({
    document: 'guides/{guideId}',
  }, async (event) => {
    const before = event.data.before.data();
    const after = event.data.after.data();
    const guideId = event.params.guideId;
    const defaultEstado = sanitizeDefaultDisponibilidadHelper(after.defaultDisponibilidad);

    if (before.estado === 'inactivo' && after.estado === 'activo') {
      moduleLogger.info('🔄 Guía reactivado - iniciando proceso', { guideId, email: after.email });

      try {
        let userRecord;
        try {
          userRecord = await getAdminAuth().getUserByEmail(after.email);
          moduleLogger.info('✅ Usuario Auth existe', { uid: userRecord.uid });
        } catch (authError) {
          if (authError.code === 'auth/user-not-found') {
            userRecord = await getAdminAuth().createUser({
              email: after.email,
              emailVerified: false,
              disabled: false
            });
            moduleLogger.info('✅ Usuario Auth creado', { uid: userRecord.uid });
          } else {
            throw authError;
          }
        }

        await getAdminAuth().setCustomUserClaims(userRecord.uid, {
          role: 'guide',
          guideId: guideId
        });

        await getDb().collection('guides').doc(guideId).update({
          uid: userRecord.uid,
          updatedAt: FirestoreFieldValue.serverTimestamp()
        });

        const firebaseLink = await getAdminAuth().generatePasswordResetLink(after.email);
        const urlObj = new URL(firebaseLink);
        const oobCode = urlObj.searchParams.get('oobCode');
        const directLink = `${appUrl}/set-password.html?mode=resetPassword&oobCode=${oobCode}`;

        moduleLogger.info('🔗 Link generado para reactivación', { email: after.email });

        await vendorCostsModule.sendEmail({
          to: after.email,
          subject: `Reactivation - ${getBrand().name}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #333;">Account Reactivated</h2>
              <p>Hello ${after.nombre || ''},</p>
              <p>Your account has been reactivated in ${getBrand().name}.</p>
              <p>To set your new password, use the button below:</p>
              <div style="margin: 20px 0;">
                <a href="${directLink}" style="background-color: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">
                  Set Password
                </a>
              </div>
              <p>Or copy and paste this link into your browser:</p>
              <p style="word-break: break-all; color: #666; background: #f5f5f5; padding: 10px; border-radius: 4px;">${directLink}</p>

              <div style="background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px; margin: 20px 0; border-radius: 4px;">
                <p style="margin: 0; color: #92400e; font-weight: bold;">⏰ This link expires in 1 hour</p>
                <p style="margin: 8px 0 0 0; color: #92400e; font-size: 14px;">
                  If the link expires, you can request a new one from the password setup page by entering your email.
                </p>
              </div>

              <hr style="border: 1px solid #eee; margin: 20px 0;">
              <p style="color: #999; font-size: 12px;">${getBrand().name}</p>
            </div>
          `
        });
        moduleLogger.info('📧 Email reactivación enviado', { email: after.email });

        await getDb().collection('notifications').add({
          guiaId: guideId,
          tipo: 'REACTIVACION',
          emailTo: after.email,
          invitationLink: directLink,
          status: 'sent',
          createdAt: FirestoreFieldValue.serverTimestamp()
        });

        moduleLogger.info('🔄 Iniciando generación de turnos para guía reactivado', { guideId });

        const today = new Date();
        let totalCreated = 0;

        for (let monthOffset = 0; monthOffset < 3; monthOffset++) {
          const targetDate = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
          const year = targetDate.getFullYear();
          const month = targetDate.getMonth();

          const created = await generateMonthShiftsHelper(guideId, year, month, defaultEstado);
          totalCreated += created;

          moduleLogger.info(`📅 Mes ${monthOffset + 1}/3 generado`, {
            guideId,
            year,
            month: month + 1,
            shifts: created
          });
        }

        moduleLogger.info('✅ Turnos generados exitosamente para reactivación', {
          guideId,
          email: after.email,
          totalShifts: totalCreated
        });

      } catch (error) {
        moduleLogger.error('❌ Error onUpdateGuide reactivación', { error: error.message, stack: error.stack, guideId });
        await getDb().collection('notifications').add({
          guiaId: guideId,
          tipo: 'REACTIVACION',
          emailTo: after.email,
          status: 'failed',
          errorMessage: error.message,
          createdAt: FirestoreFieldValue.serverTimestamp()
        });
      }
    }
  });

  const resendInvitation = callFactory({
  }, async (request) => {
    const { email } = request.data;
    const { auth } = request;

    if (!auth || auth.token.role !== 'manager') {
      throw new HttpsErrorCtor('permission-denied', 'Solo los managers pueden reenviar invitaciones.');
    }

    if (!email) {
      throw new HttpsErrorCtor('invalid-argument', 'Email requerido');
    }

    try {
      moduleLogger.info('Reenviando invitación', { email });

      try {
        await getAdminAuth().getUserByEmail(email);
      } catch (error) {
        throw new HttpsErrorCtor('not-found', 'Usuario no encontrado');
      }

      const firebaseLink = await getAdminAuth().generatePasswordResetLink(email);
      const urlObj = new URL(firebaseLink);
      const oobCode = urlObj.searchParams.get('oobCode');
      const directLink = `${appUrl}/set-password.html?mode=resetPassword&oobCode=${oobCode}`;

      moduleLogger.info('Nuevo link generado', { email, oobCode: oobCode.substring(0, 10) + '...' });

      await vendorCostsModule.sendEmail({
        to: email,
        subject: `New invitation - ${getBrand().name}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">New invitation</h2>
            <p>You requested a new invitation link.</p>
            <p>To set your password, use the button below:</p>
            <div style="margin: 20px 0;">
              <a href="${directLink}" style="background-color: #3b82f6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; display: inline-block;">
                Set Password
              </a>
            </div>
            <p>Or copy and paste this link into your browser:</p>
            <p style="word-break: break-all; color: #666; background: #f5f5f5; padding: 10px; border-radius: 4px;">${directLink}</p>

            <div style="background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px; margin: 20px 0; border-radius: 4px;">
              <p style="margin: 0; color: #92400e; font-weight: bold;">⏰ This link expires in 1 hour</p>
              <p style="margin: 8px 0 0 0; color: #92400e; font-size: 14px;">
                If you need another link, request it again from the password setup page.
              </p>
            </div>

            <hr style="border: 1px solid #eee; margin: 20px 0;">
            <p style="color: #999; font-size: 12px;">${getBrand().name}</p>
          </div>
        `
      });
      moduleLogger.info('Email reenviado exitosamente', { email });

      return { success: true, message: 'Invitación reenviada correctamente' };

    } catch (error) {
      moduleLogger.error('Error reenviando invitación', { email, error: error.message });
      throw new HttpsErrorCtor('internal', `Error: ${error.message}`);
    }
  });

  const assignGuideClaims = requestFactory({ cors: true }, async (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length)
        : null;

      if (!token) {
        res.status(401).json({ error: 'Authorization token requerido' });
        return;
      }

      const decoded = await getAdminAuth().verifyIdToken(token);
      const { uid, guideId } = req.body || {};

      if (!uid || !guideId) {
        res.status(400).json({ error: 'uid y guideId requeridos' });
        return;
      }

      if (decoded.uid !== uid) {
        res.status(403).json({ error: 'UID no autorizado' });
        return;
      }

      const guideSnap = await getDb().collection('guides').doc(guideId).get();
      if (!guideSnap.exists) {
        res.status(404).json({ error: 'Guía no encontrado' });
        return;
      }

      const guideData = guideSnap.data();
      const guideEmail = (guideData.email || '').toLowerCase();
      const tokenEmail = (decoded.email || '').toLowerCase();
      if (!guideEmail || guideEmail !== tokenEmail) {
        res.status(403).json({ error: 'Email no autorizado para este guía' });
        return;
      }

      await getAdminAuth().setCustomUserClaims(uid, { role: 'guide', guideId });
      await getDb().collection('guides').doc(guideId).update({
        uid: uid,
        updatedAt: FirestoreFieldValue.serverTimestamp()
      });

      moduleLogger.info('Claims assigned (verified)', { uid, guideId });
      res.json({ success: true });
    } catch (error) {
      moduleLogger.error('Error assigning claims', { error: error.message });
      res.status(500).json({ error: error.message });
    }
  });

  const retryGuideInvitation = taskFactory(
    {
      retryConfig: { maxAttempts: 1, maxRetrySeconds: 60 },
      rateLimits: { maxConcurrentDispatches: 1 },
      region: 'us-central1',
    },
    async (req) => {
      const { guideId, email, nombre } = req.data;
      const db = getDb();
      const guideRef = db.collection('guides').doc(guideId);

      try {
        const { emailPayload } = await generateGuideInvitationEmail(email, nombre);
        const sent = await vendorCostsModule.sendEmail(emailPayload);

        if (!sent) {
          await guideRef.update({
            emailPending: FirestoreFieldValue.delete(),
            emailFailed: true,
            updatedAt: FirestoreFieldValue.serverTimestamp()
          });
          console.error(`Retry also failed for ${email}: demo inbox write returned false`);
          return;
        }

        await guideRef.update({
          emailPending: FirestoreFieldValue.delete(),
          emailFailed: FirestoreFieldValue.delete(),
          updatedAt: FirestoreFieldValue.serverTimestamp()
        });
        console.log(`Retry email sent successfully to ${email}`);
      } catch (retryError) {
        await guideRef.update({
          emailPending: FirestoreFieldValue.delete(),
          emailFailed: true,
          updatedAt: FirestoreFieldValue.serverTimestamp()
        });
        console.error(`Retry also failed for ${email}:`, retryError);
      }
    }
  );

  return {
    onCreateGuide,
    onUpdateGuide,
    resendInvitation,
    assignGuideClaims,
    retryGuideInvitation
  };
}

module.exports = {
  ...createGuidesAuthModule(),
  createGuidesAuthModule
};
