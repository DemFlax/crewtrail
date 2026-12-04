const { normalizeBlockIds, storedBlockIds, parseMakeResult, makeResultUpdate } = require('../src/bookeo-make-results');

describe('Make result contract', () => {
  it('normalizes arrays and comma-separated IDs without storing prose or generic replies', () => {
    expect(normalizeBlockIds('id1, id2', ['id2', 'Accepted', 'Meeting point to be confirmed', 'id3'])).toEqual(['id1', 'id2', 'id3']);
    expect(storedBlockIds({ status: 'UNBLOCKED', bookeoId: 'legacy-resolved-id' })).toEqual([]);
  });

  it.each(['con_reservas', 'ya_cerrado'])('finishes %s without ownership of a manual/virtual close', resultado => {
    const parsed = parseMakeResult({ accion: 'bloquear', resultado, blockId: '', blockIds: [] }, 'BLOQUEAR');
    expect(makeResultUpdate(parsed)).toMatchObject({ status: 'BLOCK_NOT_NEEDED', bookeoIds: [], bookeoId: null, reviewRequired: false });
  });

  it.each(['bloqueado', 'ya_bloqueado'])('stores all actual IDs for %s, including those on a different time', resultado => {
    const parsed = parseMakeResult({ accion: 'bloquear', resultado, blockId: 'id1,id2', blockIds: ['id2'],
      horarios: [{ hora: '17:15', estado: resultado, blockId: 'id1' }, { hora: '19:15', estado: resultado, blockId: 'id3' }] }, 'BLOQUEAR');
    expect(makeResultUpdate(parsed)).toMatchObject({ status: 'BLOCKED', bookeoIds: ['id1', 'id2', 'id3'], bookeoId: 'id1,id2,id3',
      bookeoHorarios: [{ hora: '17:15', estado: resultado, blockId: 'id1' }, { hora: '19:15', estado: resultado, blockId: 'id3' }] });
  });

  it.each(['Accepted', 'OK', 'Se ha bloqueado el turno', '224FNEN371A0FD48D32D', '{broken', null])('does not turn a raw response into a block ID: %s', value => {
    expect(makeResultUpdate(parseMakeResult(value, 'BLOQUEAR'))).toMatchObject({ status: 'BLOCKED_PENDING_ID', bookeoId: null });
  });

  it('accepts JSON strings and the legacy explicit JSON ID', () => {
    expect(parseMakeResult('{"accion":"bloquear","resultado":"ya_bloqueado","blockIds":["id1"]}', 'BLOQUEAR').kind).toBe('blocked');
    expect(parseMakeResult({ id: 'legacy-id' }, 'BLOQUEAR').kind).toBe('blocked');
  });

  it.each([
    { resultado: 'bloqueado', blockId: '' },
    { resultado: 'ya_bloqueado', blockIds: [] },
    { resultado: 'unexpected', blockId: 'id1' },
    { resultado: 'ya_cerrado', blockId: 'id1' },
    { accion: 'desbloquear', resultado: 'bloqueado', blockId: 'id1' },
    { accion: 'other', resultado: 'bloqueado', blockId: 'id1' }
  ])('keeps a contradictory/incomplete result visible: %j', body => {
    expect(makeResultUpdate(parseMakeResult(body, 'BLOQUEAR')).status).toBe('BLOCK_ERROR');
  });

  it('retains previously known IDs when a no-op cannot explain them', () => {
    const update = makeResultUpdate(parseMakeResult({ resultado: 'ya_cerrado' }, 'BLOQUEAR'), { status: 'BLOCKED', bookeoId: 'id1' });
    expect(update).toMatchObject({ status: 'BLOCK_ERROR', bookeoIds: ['id1'], reviewRequired: true });
  });

  it('preserves IDs created before a failed blocking operation', () => {
    const update = makeResultUpdate(parseMakeResult({ accion: 'bloquear', resultado: 'error', blockId: 'id1' }, 'BLOQUEAR'));
    expect(update).toMatchObject({ status: 'BLOCK_ERROR', bookeoIds: ['id1'], reviewRequired: true });
  });

  it('does not conceal an error on one time under an aggregate blocked response', () => {
    expect(makeResultUpdate(parseMakeResult({ resultado: 'bloqueado', blockId: 'id1',
      horarios: [{ hora: '18:15', estado: 'error', blockId: '' }] }, 'BLOQUEAR'))).toMatchObject({ status: 'BLOCK_ERROR', bookeoId: 'id1' });
  });

  it('treats removed and already absent IDs as a complete unlock', () => {
    const update = makeResultUpdate(parseMakeResult({ accion: 'desbloquear', resultado: 'desbloqueado', blockIds: ['id1', 'id2'],
      desbloqueados: ['id1'], noExistian: ['id2'], fallidos: [] }, 'DESBLOQUEAR'), { bookeoId: 'id1,id2' });
    expect(update).toMatchObject({ status: 'UNBLOCKED', bookeoIds: [], bookeoId: null, reviewRequired: false });
  });

  it.each([['id2'], [{ blockId: 'id2', error: 'failed' }], [{ unknownDetail: 'failed' }]].map(value => [value]))('preserves unresolved IDs with failed details %j', fallidos => {
    const update = makeResultUpdate(parseMakeResult({ accion: 'desbloquear', resultado: 'parcial', desbloqueo: 'success',
      blockId: 'id1,id2', desbloqueados: ['id1'], fallidos }, 'DESBLOQUEAR'), { bookeoId: 'id1,id2' });
    expect(update).toMatchObject({ status: 'UNBLOCK_PARTIAL', bookeoIds: ['id2'], bookeoId: 'id2', reviewRequired: true });
  });

  it('does not mark a contradictory success with failures as fully unlocked', () => {
    expect(makeResultUpdate(parseMakeResult({ resultado: 'desbloqueado', blockIds: ['id1'], fallidos: ['id1'] }, 'DESBLOQUEAR'),
      { bookeoId: 'id1' }).status).toBe('UNBLOCK_PARTIAL');
  });

  it('does not discard a known ID missing from a complete-unlock response', () => {
    expect(makeResultUpdate(parseMakeResult({ resultado: 'desbloqueado', blockId: 'id1' }, 'DESBLOQUEAR'),
      { bookeoId: 'id1,id2' })).toMatchObject({ status: 'UNBLOCK_PARTIAL', bookeoIds: ['id2'] });
  });

  it('lets an explicit error take precedence over the legacy success flag', () => {
    expect(makeResultUpdate(parseMakeResult({ resultado: 'error', desbloqueo: 'success', blockId: 'id1' }, 'DESBLOQUEAR'),
      { bookeoId: 'id1' })).toMatchObject({ status: 'UNBLOCK_ERROR', bookeoIds: ['id1'] });
  });

  it('does not give automatic ownership to unsolicited external callbacks', () => {
    expect(makeResultUpdate(parseMakeResult({ resultado: 'ya_bloqueado', blockId: 'id1' }, 'BLOQUEAR'), {}, { external: true }).status).toBe('BLOCKED_EXTERNAL');
  });
});
