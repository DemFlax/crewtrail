const functions = require('../index');

describe('frontend callable function names', () => {
  test.each([
    'proxyValidateTour', 'proxyAddGuideToEvent', 'proxyRemoveGuideFromEvent',
    'proxyGetEventDetails', 'proxyGetAssignedTours', 'proxyGetUnassignedTours',
    'proxyGetGuideAssignmentCount', 'proxyGetAssignedToursForGuide', 'proxyGetVendorCosts',
    'proxyUploadSingleVendorTicket', 'proxyWriteVendorCostsToSheet',
    'proxyCheckTicketHashes',
    'getTourGuideGroup', 'saveTourGuideGroup', 'retryTourGuideGroupCalendar',
    'changeGuideAfternoonAvailability', 'appendVendorCosts',
    'createTradeOffer', 'claimTradeOffer', 'cancelTradeOffer',
    'guideApproveReport', 'guideRejectReport', 'uploadOfficialInvoice',
    'manualGenerateGuideInvoices', 'refreshGuideInvoice', 'managerApproveInvoice',
    'managerRejectInvoice', 'managerSendToGuide', 'resendAccountingEmail'
  ])('%s remains exported', name => {
    expect(functions[name]).toBeDefined();
  });
});
