export function clamp(value, min = 0, max = 1) {
  const n = Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, n));
}

export function nowIso() {
  return new Date().toISOString();
}

export function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function nextId(state, prefix) {
  const seen = new Set();
  const arrays = [
    state.state?.recent_conversation,
    state.state?.memory_index,
    state.state?.deep_memory,
    state.state?.recent_tool_runs,
    state.state?.archived_tool_runs
  ];
  for (const arr of arrays) {
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item?.id) seen.add(item.id);
      }
    }
  }
  let n = 1;
  while (seen.has(`${prefix}_${String(n).padStart(4, '0')}`)) n += 1;
  return `${prefix}_${String(n).padStart(4, '0')}`;
}

export function uniqueStrings(values = []) {
  return [...new Set(values.filter(Boolean).map(String))];
}

export function topicTerms(text = '') {
  return uniqueStrings(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((x) => x.length >= 4)
      .slice(0, 10)
  );
}

export function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

export function escapeHtml(text = '') {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function decayRecency(recency) {
  return clamp(recency * 0.98, 0, 1);
}
