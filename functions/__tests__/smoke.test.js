const adminMock = require('../__mocks__/firebase-admin');
const functionsMock = require('../__mocks__/firebase-functions');
const axiosMock = require('../__mocks__/axios');
const googleapisMock = require('../__mocks__/googleapis');

describe('Vitest smoke setup', () => {
  it('loads reusable mocks for Cloud Functions tests', async () => {
    const db = adminMock.getFirestore();
    const guides = db.collection('guides');
    const guideDoc = guides.doc('guide-1');
    const guideSnapshot = await guideDoc.get();

    expect(typeof adminMock.getAuth).toBe('function');
    expect(typeof guides.where).toBe('function');
    expect(guideSnapshot.exists).toBe(true);

    const wrappedCallable = functionsMock.https.onCall(async () => 'ok');
    const wrappedScheduler = functionsMock.scheduler.onSchedule({}, async () => 'ok');

    expect(typeof wrappedCallable).toBe('function');
    expect(typeof wrappedScheduler).toBe('function');
    expect(typeof functionsMock.logger.info).toBe('function');

    const axiosResponse = await axiosMock.post('/health');
    expect(axiosResponse.status).toBe(200);

    const sheets = googleapisMock.google.sheets({ version: 'v4' });
    const drive = googleapisMock.google.drive({ version: 'v3' });

    await expect(sheets.spreadsheets.values.append()).resolves.toMatchObject({
      data: {
        updates: {
          updatedRows: 1
        }
      }
    });
    await expect(drive.files.create()).resolves.toMatchObject({
      data: {
        id: 'mock-drive-file-id'
      }
    });
  });
});
