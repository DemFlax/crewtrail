// Contrato Make de 02/10/2026. No confundir un texto humano con un ID.
const BLOCK_RESULTS = new Set(['bloqueado', 'ya_bloqueado', 'con_reservas', 'ya_cerrado', 'error']);
const UNBLOCK_RESULTS = new Set(['desbloqueado', 'parcial', 'error']);
const REVIEW_STATUSES = ['BLOCKED_PENDING_ID', 'BLOCK_ERROR', 'UNBLOCK_PENDING_CONFIRM', 'UNBLOCK_ERROR', 'UNBLOCK_PARTIAL'];

function normalizeBlockIds(...values) {
  const ids = [];
  for (const value of values.flat(Infinity)) {
    if (typeof value !== 'string') continue;
    for (const item of value.split(',')) {
      const id = item.trim();
      if (/^[a-zA-Z0-9_-]{1,160}$/.test(id) && !/^(accepted|ok|success|null|undefined)$/i.test(id) && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

function storedBlockIds(data = {}) {
  if (['UNBLOCKED', 'UNBLOCKED_EXTERNAL'].includes(data.status)) return [];
  return normalizeBlockIds(data.bookeoIds, data.bookeoId);
}

function responseAction(body = {}) {
  if (body.accion === 'bloquear') return 'BLOQUEAR';
  if (body.accion === 'desbloquear') return 'DESBLOQUEAR';
  if (['desbloqueado', 'parcial'].includes(body.resultado) || String(body.desbloqueo || '').toLowerCase() === 'success') return 'DESBLOQUEAR';
  return 'BLOQUEAR';
}

function parseMakeResult(value, action) {
  let body = value;
  if (typeof body === 'string' && body.trim().startsWith('{')) {
    try { body = JSON.parse(body); } catch { /* Respuesta incompleta: mantener la incidencia. */ }
  }
  const object = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const horarios = Array.isArray(object.horarios) ? object.horarios.filter(item => item && typeof item === 'object').map(item => ({
    hora: typeof item.hora === 'string' ? item.hora : '',
    estado: typeof item.estado === 'string' ? item.estado : '',
    blockId: normalizeBlockIds(item.blockId).join(',')
  })) : [];
  const ids = normalizeBlockIds(object.blockId, object.blockIds, object.id, object.bookeoId, horarios.map(item => item.blockId));
  const structured = Object.prototype.hasOwnProperty.call(object, 'resultado');
  const result = typeof object.resultado === 'string' ? object.resultado : '';
  const base = { body: object, action, ids, horarios, structured, result,
    message: typeof object.mensaje === 'string' ? object.mensaje.slice(0, 2000) : '' };
  if (structured) {
    if ((object.accion && (!['bloquear', 'desbloquear'].includes(object.accion) || responseAction(object) !== action)) || !(action === 'BLOQUEAR' ? BLOCK_RESULTS : UNBLOCK_RESULTS).has(result)) {
      return { ...base, kind: 'error', warning: 'Respuesta de Make no compatible con la operación solicitada.' };
    }
    if (action === 'BLOQUEAR') {
      if (horarios.some(item => item.estado === 'error')) return { ...base, kind: 'error', warning: 'Bookeo informó un fallo en alguno de los horarios; conservar los IDs creados.' };
      if (['bloqueado', 'ya_bloqueado'].includes(result)) return ids.length
        ? { ...base, kind: 'blocked' }
        : { ...base, kind: 'error', warning: 'Make confirmó un bloqueo sin IDs utilizables.' };
      if (['con_reservas', 'ya_cerrado'].includes(result)) return ids.length
        ? { ...base, kind: 'error', warning: 'Make devolvió IDs junto a un resultado sin bloqueo.' }
        : { ...base, kind: 'noop' };
      return { ...base, kind: 'error', warning: base.message || 'Bookeo no pudo completar el bloqueo.' };
    }
    const resolvedIds = normalizeBlockIds(object.desbloqueados, object.noExistian);
    const failed = Array.isArray(object.fallidos) ? object.fallidos : [];
    // Admitir formas comunes sin depender de ellas: lo desconocido permanece pendiente.
    const failedIds = normalizeBlockIds(failed.map(item => typeof item === 'string' ? item : item?.blockId || item?.id || item?.bookeoId));
    const details = { ...base, resolvedIds, failedIds, failed,
      unknownFailures: failed.some(item => !normalizeBlockIds(typeof item === 'string' ? item : item?.blockId || item?.id || item?.bookeoId).length) };
    if (result === 'error') return { ...details, kind: 'error', warning: base.message || 'Bookeo no pudo completar el desbloqueo.' };
    if (result === 'parcial' || failed.length || (object.fallidos != null && !Array.isArray(object.fallidos))) return { ...details, kind: 'partial' };
    return { ...details, kind: 'unblocked' };
  }
  // Compatibilidad: JSON antiguo con ID explícito o confirmación de desbloqueo.
  if (action === 'DESBLOQUEAR' && String(object.desbloqueo || '').toLowerCase() === 'success') return { ...base, kind: 'unblocked' };
  if (action === 'BLOQUEAR' && ids.length) return { ...base, kind: 'blocked' };
  return { ...base, kind: 'pending' };
}

function makeResultUpdate(parsed, previous = {}, { external = false } = {}) {
  const knownIds = normalizeBlockIds(storedBlockIds(previous), parsed.ids);
  const update = { makeResult: parsed.result || null, makeMessage: parsed.message,
    makeAction: parsed.action, makeStructured: parsed.structured,
    ...(parsed.horarios.length ? { bookeoHorarios: parsed.horarios } : {}) };
  let ids = knownIds;
  if (parsed.kind === 'blocked') update.status = external ? 'BLOCKED_EXTERNAL' : 'BLOCKED';
  else if (parsed.kind === 'noop') {
    if (knownIds.length) {
      update.status = 'BLOCK_ERROR';
      update.warning = 'Resultado sin bloqueo recibido mientras conservamos IDs sin resolver. Revisar antes de descartarlos.';
    } else update.status = 'BLOCK_NOT_NEEDED';
  } else if (parsed.action === 'DESBLOQUEAR') {
    if (parsed.kind === 'unblocked') {
      const acknowledged = parsed.structured ? normalizeBlockIds(parsed.ids, parsed.resolvedIds)
        : normalizeBlockIds(previous.unblockRequestIds, knownIds);
      ids = knownIds.filter(id => !acknowledged.includes(id));
      update.status = ids.length ? 'UNBLOCK_PARTIAL' : external ? 'UNBLOCKED_EXTERNAL' : 'UNBLOCKED';
      if (ids.length) update.warning = 'El desbloqueo no confirma todos los IDs conocidos; revisar los restantes.';
    } else {
      const removed = new Set(parsed.resolvedIds || []);
      ids = normalizeBlockIds(knownIds.filter(id => !removed.has(id)), parsed.failedIds);
      update.status = parsed.kind === 'pending' ? 'UNBLOCK_PENDING_CONFIRM' : parsed.kind === 'partial' ? 'UNBLOCK_PARTIAL' : 'UNBLOCK_ERROR';
      update.warning = parsed.warning || (parsed.kind === 'partial' ? 'Desbloqueo parcial; conservar y revisar los IDs pendientes.' : 'Esperando confirmación del desbloqueo.');
    }
    update.desbloqueados = normalizeBlockIds(parsed.body.desbloqueados);
    update.noExistian = normalizeBlockIds(parsed.body.noExistian);
    update.failedBlockIds = parsed.failedIds || [];
    update.unknownFailures = Boolean(parsed.unknownFailures);
  } else {
    update.status = parsed.kind === 'error' ? 'BLOCK_ERROR' : external ? 'BLOCKED_EXTERNAL_PENDING_ID' : 'BLOCKED_PENDING_ID';
    update.warning = parsed.warning || 'Esperando respuesta completa de Make con el resultado del bloqueo.';
  }
  update.bookeoIds = ids;
  update.bookeoId = ids.length ? ids.join(',') : null;
  update.reviewRequired = REVIEW_STATUSES.includes(update.status);
  return update;
}

module.exports = { normalizeBlockIds, storedBlockIds, responseAction, parseMakeResult, makeResultUpdate, REVIEW_STATUSES };
