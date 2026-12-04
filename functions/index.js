// =========================================
// CARGAR VARIABLES DE ENTORNO (.env)
// =========================================
require('dotenv').config();

// =========================================
// IMPORTS
// =========================================
const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onTaskDispatched } = require('firebase-functions/v2/tasks');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getFunctions } = require('firebase-admin/functions');
const { logger } = require('firebase-functions');
const functions = require('firebase-functions/v1');

initializeApp();

// SECRETS (Secret Manager)
const vendorCosts = require('./src/vendor-costs');
const guideInvoices = require('./src/guide-invoices');
const trades = require('./src/trades');
const cronVendorChecks = require('./src/cron-vendor-checks');
const vendorCostsFactory = vendorCosts.createVendorCostsModule
  ? vendorCosts
  : require('./src/vendor-costs.js');
if (!vendorCosts.appendVendorCosts && vendorCostsFactory.createVendorCostsModule) {
  Object.assign(vendorCosts, vendorCostsFactory.createVendorCostsModule({
    functions,
    HttpsError,
    logger,
    getFirestore,
    FieldValue
  }));
}
const proxyAppsScript = require('./src/proxy-appsscript');
const { APP_URL, MANAGER_EMAIL, deleteQueryBatch } = require('./src/shared');
const { createShiftsModule } = require('./src/shifts');
const { createGuidesAuthModule } = require('./src/guides-auth');
const shiftsModule = createShiftsModule({
  onSchedule,
  onCall,
  HttpsError,
  logger,
  getFirestore,
  FieldValue,
  APP_URL,
  MANAGER_EMAIL,
  deleteQueryBatch,
  vendorCosts
});
const guidesAuth = createGuidesAuthModule({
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
  generateMonthShifts: shiftsModule.generateMonthShifts,
  sanitizeDefaultDisponibilidad: shiftsModule.sanitizeDefaultDisponibilidad,
  vendorCosts
});

// =========================================
// GUIDES / AUTH MODULE
// =========================================
exports.onCreateGuide = guidesAuth.onCreateGuide;
exports.onUpdateGuide = guidesAuth.onUpdateGuide;
exports.resendInvitation = guidesAuth.resendInvitation;
exports.assignGuideClaims = guidesAuth.assignGuideClaims;
const demoAuth = require('./src/demo-auth');
exports.demoSignIn = demoAuth.demoSignIn;
exports.requestPasswordReset = demoAuth.requestPasswordReset;
exports.retryGuideInvitation = guidesAuth.retryGuideInvitation;
exports.getTourEmailGuides = require('./src/tour-email-guides').getTourEmailGuides;
const tourGuideGroups = require('./src/tour-guide-groups');
exports.getTourGuideGroup = tourGuideGroups.getTourGuideGroup;
exports.saveTourGuideGroup = tourGuideGroups.saveTourGuideGroup;
exports.retryTourGuideGroupCalendar = tourGuideGroups.retryTourGuideGroupCalendar;

// =========================================
// SYNC CANCELLATIONS MODULE
// =========================================
const syncCancellations = require('./src/sync-cancellations');
exports.manualSyncCancellations = syncCancellations.manualSyncCancellations;

// =========================================
// DEMO RESET MODULE
// =========================================
exports.resetDemo = require('./src/demo-reset').resetDemo;

// =========================================
// SECOND TURN ALERTS MODULE
// =========================================
const secondTurnAlerts = require('./src/second-turn-alerts');
exports.checkSecondTurnAlerts = secondTurnAlerts.checkSecondTurnAlerts;
const guideAvailability = require('./src/guide-availability');
exports.changeGuideAfternoonAvailability = guideAvailability.changeGuideAfternoonAvailability;
exports.notifyGuideAvailabilityLost = guideAvailability.notifyGuideAvailabilityLost;

// =========================================
// VENDOR ARRIVAL ALERTS MODULE
// =========================================
// sendVendorArrivalAlerts (4.8): no es una de las 7 tareas programadas de la
// demo; su codigo queda disponible en ./src/vendor-arrival-alerts pero deja
// de exportarse, igual que la tarea de Bookeo cada 2 horas.

exports.deleteShiftAssignment = shiftsModule.deleteShiftAssignment;
exports.generateShifts = shiftsModule.generateShifts;
exports.deleteShifts = shiftsModule.deleteShifts;


// =========================================
// VENDOR COSTS MODULE - VERIFACTU
// =========================================
exports.registerVendorCost = vendorCosts.registerVendorCost;
exports.calculateSalaryPreview = vendorCosts.calculateSalaryPreview;
exports.generateGuideInvoices = guideInvoices.generateGuideInvoices;
exports.managerSendToGuide = guideInvoices.managerSendToGuide;
exports.guideApproveReport = guideInvoices.guideApproveReport;
exports.guideRejectReport = guideInvoices.guideRejectReport;
exports.uploadOfficialInvoice = guideInvoices.uploadOfficialInvoice;
exports.checkUploadDeadlines = cronVendorChecks.checkUploadDeadlines;
exports.manualGenerateGuideInvoices = guideInvoices.manualGenerateGuideInvoices;
exports.refreshGuideInvoice = guideInvoices.refreshGuideInvoice;
exports.managerApproveInvoice = guideInvoices.managerApproveInvoice;
exports.managerRejectInvoice = guideInvoices.managerRejectInvoice;
exports.resendAccountingEmail = guideInvoices.resendAccountingEmail;
exports.checkMissingCosts = cronVendorChecks.checkMissingCosts;
exports.appendVendorCosts = vendorCosts.appendVendorCosts;
exports.createTradeOffer = trades.createTradeOffer;
exports.claimTradeOffer = trades.claimTradeOffer;
exports.cancelTradeOffer = trades.cancelTradeOffer;
exports.expireTradeOffers = trades.expireTradeOffers;



exports.generateMonthlyShifts = shiftsModule.generateMonthlyShifts;

exports.simulateBooking = require('./src/demo-simulate').simulateBooking;

Object.assign(exports, proxyAppsScript);

// FORCE DEPLOY REFRESH

// Runtime: Node.js 22
