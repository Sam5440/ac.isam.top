export function sourceFingerprint(source) {
  const text = String(source ?? '');
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return `${text.length}:${first >>> 0}:${second >>> 0}`;
}

export function translationsForSource(value, fingerprint, channels) {
  if (value?.source !== fingerprint || !value.translations || typeof value.translations !== 'object') return {};
  return Object.fromEntries(
    channels
      .filter((channel) => typeof value.translations[channel] === 'string' && value.translations[channel])
      .map((channel) => [channel, value.translations[channel]]),
  );
}

export function resetTranslationRecordForSource(record, fingerprint) {
  if (record.source === fingerprint) return false;
  record.source = fingerprint;
  record.zh = {};
  record.status = {};
  return true;
}

export function translationTaskId(key, fingerprint, epoch = 0) {
  return `${key}\u0000${fingerprint}\u0000${epoch}`;
}
