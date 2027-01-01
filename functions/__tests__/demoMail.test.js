const { sendDemoMail, writeBookingEmails } = require('../src/demo-mail');

function inbox() {
  const documents = [];
  const db = {
    collection(name) {
      expect(name).toBe('demo_inbox');
      return {
        async add(data) {
          const id = `message-${documents.length + 1}`;
          documents.push({ id, ...data });
          return { id };
        }
      };
    }
  };
  return { db, documents };
}

test('stores the complete message and defaults sendAt to now', async () => {
  const { db, documents } = inbox();
  const before = Date.now();
  const id = await sendDemoMail(db, { to: 'guest@example.com', subject: 'Hello', text: 'Plain', html: '<p>Plain</p>', source: 'test' });
  expect(id).toBe('message-1');
  expect(documents[0]).toMatchObject({ to: 'guest@example.com', subject: 'Hello', text: 'Plain', html: '<p>Plain</p>', source: 'test' });
  expect(documents[0].sendAt.getTime()).toBeGreaterThanOrEqual(before);
  expect(documents[0].createdAt.getTime()).toBeGreaterThanOrEqual(before);
});

test('keeps the names of the attachments, not their content', async () => {
  const { db, documents } = inbox();
  const attachments = [{ content: 'JVBERi0=', filename: 'invoice.pdf', type: 'application/pdf' }];
  await sendDemoMail(db, { to: 'accounting@example.com', subject: 'Invoice', attachments });
  await sendDemoMail(db, { to: 'guest@example.com', subject: 'Hello' });
  expect(documents[0].attachments).toEqual(['invoice.pdf']);
  expect(documents[1]).not.toHaveProperty('attachments');
});

test('writes customer messages 18 hours before and 12 hours after the tour', async () => {
  const { db, documents } = inbox();
  const start = new Date('2031-03-14T12:00:00Z');
  await writeBookingEmails(db, { startTime: start, customerEmail: 'guest@example.com', customerName: 'Nira', tourName: 'City tasting', guideName: 'Rivo' });
  expect(documents).toHaveLength(2);
  expect(documents.map(mail => mail.sendAt.getTime() - start.getTime())).toEqual([-18 * 3600000, 12 * 3600000]);
  expect(documents.every(mail => mail.to === 'guest@example.com' && mail.text.includes('City tasting') === (mail.source === 'booking-before'))).toBe(true);
});
