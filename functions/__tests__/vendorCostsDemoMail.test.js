const { sendEmail } = require('../src/vendor-costs');

test('existing notification calls are stored in the demo inbox', async () => {
  const documents = [];
  const db = {
    collection(name) {
      expect(name).toBe('demo_inbox');
      return { add: async data => {
        documents.push(data);
        return { id: 'stored-message' };
      } };
    }
  };
  const sent = await sendEmail({ to: 'guide@example.com', subject: 'Shift notice', html: '<p>Details</p>' }, db);
  expect(sent).toBe(true);
  expect(documents).toHaveLength(1);
  expect(documents[0]).toMatchObject({ to: 'guide@example.com', subject: 'Shift notice', html: '<p>Details</p>', source: 'functions' });
  expect(documents[0].sendAt).toBeInstanceOf(Date);
});
