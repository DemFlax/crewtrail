const { onRequest } = require('firebase-functions/v2/https');
const { getFirestore } = require('firebase-admin/firestore');
const { logger } = require('firebase-functions');

// Firebase incorpora este principal al IAM de la función en cada despliegue.
// Sin configuración, la función queda privada y no habilita acceso anónimo.
const caller = (process.env.TOUR_EMAIL_CALLER_SERVICE_ACCOUNT || '').trim();
const SERVICE_ACCOUNT_PATTERN = /^[a-z0-9][a-z0-9._-]*@(?:[a-z0-9-]+\.iam|appspot|developer)\.gserviceaccount\.com$/;
function invocationOptions(serviceAccount, serviceAccountPattern = SERVICE_ACCOUNT_PATTERN) {
  if (serviceAccount && !serviceAccountPattern.test(serviceAccount)) {
    throw new Error('TOUR_EMAIL_CALLER_SERVICE_ACCOUNT must be a service account email');
  }
  return {
    region: 'us-central1',
    invoker: serviceAccount ? [serviceAccount] : 'private',
    cors: false,
    timeoutSeconds: 30,
    maxInstances: 3
  };
}

function createTourEmailGuidesHandler({ getDb = getFirestore, log = logger } = {}) {
  return async function tourEmailGuidesHandler(req, res) {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      res.set('Allow', 'GET');
      return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
    }

    try {
      // El teléfono permite al cliente contactar con su guía antes del tour.
      // No se leen ni devuelven DNI, dirección o datos bancarios.
      // Se incluyen inactivos para identificar al guía de un tour ya realizado.
      const snapshot = await getDb().collection('guides')
        .select('nombre', 'email', 'estado', 'telefono').get();
      const guides = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          guideId: doc.id,
          name: typeof data.nombre === 'string' ? data.nombre.trim() : '',
          email: typeof data.email === 'string' ? data.email.trim().toLowerCase() : '',
          status: typeof data.estado === 'string' ? data.estado.trim() : '',
          phone: typeof data.telefono === 'string' ? data.telefono.trim() : ''
        };
      });
      return res.status(200).json({ guides });
    } catch (error) {
      // El mensaje de un error externo puede contener datos del documento.
      log.error('Failed to read tour email guide profiles');
      return res.status(503).json({ error: 'GUIDE_PROFILES_UNAVAILABLE' });
    }
  };
}

exports.createTourEmailGuidesHandler = createTourEmailGuidesHandler;
exports.invocationOptions = invocationOptions;
exports.getTourEmailGuides = onRequest(invocationOptions(caller), createTourEmailGuidesHandler());
