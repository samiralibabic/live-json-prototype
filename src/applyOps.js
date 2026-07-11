import { BOUNDS } from './constants.js';
import { deepClone, nowIso } from './utils.js';

export function applyOps(currentState, ops = []) {
  const state = deepClone(currentState);

  for (const op of ops) {
    switch (op.op) {
      case 'update_working_self': {
        if (isPlainObject(op.changes)) {
          Object.assign(state.state.working_self, op.changes);
        }
        break;
      }
      case 'create_memory_index_entry': {
        if (isPlainObject(op.entry) && op.entry.id && op.entry.kind && op.entry.title && op.entry.summary) {
          if (!state.state.memory_index.find((e) => e.id === op.entry.id)) {
            state.state.memory_index.push({
              id: op.entry.id,
              kind: op.entry.kind || 'episode_summary',
              title: op.entry.title || '',
              summary: op.entry.summary || '',
              entities: Array.isArray(op.entry.entities) ? op.entry.entities : [],
              salience: typeof op.entry.salience === 'number' ? op.entry.salience : 0.5,
              recency: typeof op.entry.recency === 'number' ? op.entry.recency : 1,
              unresolved: !!op.entry.unresolved,
              links_to: Array.isArray(op.entry.links_to) ? op.entry.links_to : []
            });
          }
        }
        break;
      }
      case 'archive_to_deep_memory': {
        if (!Array.isArray(op.ids) || !isPlainObject(op.deep_memory_entry)) break;
        const remaining = [];
        const archived = [];
        for (const item of state.state.recent_conversation) {
          if (op.ids.includes(item.id)) {
            archived.push(item);
          } else {
            remaining.push(item);
          }
        }
        state.state.recent_conversation = remaining;
        if (archived.length > 0) {
          const entry = {
            ...op.deep_memory_entry,
            id: op.deep_memory_entry.id || `d_${String(state.state.deep_memory.length + 1).padStart(4, '0')}`,
            items: archived.map((a) => a.id)
          };
          state.state.deep_memory.push(entry);
        }
        if (archived.length > 0) {
          state.state.compactions.push({
            at: nowIso(),
            source_ids: archived.map((a) => a.id),
            replacement_id: op.deep_memory_entry.id || state.state.deep_memory.at(-1)?.id || ''
          });
        }
        break;
      }
      case 'reorder_memory_index': {
        if (!Array.isArray(op.order)) break;
        const keepIds = new Set(op.order);
        state.state.memory_index = [
          ...op.order.map((id) => state.state.memory_index.find((e) => e.id === id)).filter(Boolean),
          ...state.state.memory_index.filter((e) => !keepIds.has(e.id))
        ];
        break;
      }
      case 'drop_memory_index_entry': {
        if (Array.isArray(op.ids)) {
          const dropSet = new Set(op.ids);
          state.state.memory_index = state.state.memory_index.filter((e) => !dropSet.has(e.id));
        }
        break;
      }
      case 'update_deep_memory_entry': {
        if (!op.id || !isPlainObject(op.changes)) break;
        const idx = state.state.deep_memory.findIndex((e) => e.id === op.id);
        if (idx >= 0) {
          state.state.deep_memory[idx] = { ...state.state.deep_memory[idx], ...op.changes };
        }
        break;
      }
      case 'drop_deep_memory_entry': {
        if (Array.isArray(op.ids)) {
          const dropSet = new Set(op.ids);
          state.state.deep_memory = state.state.deep_memory.filter((e) => !dropSet.has(e.id));
        }
        break;
      }
      default:
        break;
    }
  }

  boundForegroundState(state);

  return state;
}

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function boundForegroundState(state) {
  if (state.state.recent_conversation.length > BOUNDS.MAX_RECENT_CONVERSATION) {
    state.state.recent_conversation = state.state.recent_conversation.slice(-BOUNDS.MAX_RECENT_CONVERSATION);
  }
  if (state.state.recent_tool_runs.length > BOUNDS.MAX_RECENT_TOOL_RUNS) {
    const excess = state.state.recent_tool_runs.slice(0, -BOUNDS.MAX_RECENT_TOOL_RUNS);
    for (const run of excess) {
      run.prunable = true;
    }
    state.state.archived_tool_runs.push(...excess.filter((r) => r.prunable));
    state.state.recent_tool_runs = state.state.recent_tool_runs.slice(-BOUNDS.MAX_RECENT_TOOL_RUNS);
  }
  if (state.state.memory_index.length > BOUNDS.MAX_MEMORY_INDEX) {
    const sorted = [...state.state.memory_index].sort((a, b) => (b.salience ?? 0) - (a.salience ?? 0));
    state.state.memory_index = sorted.slice(0, BOUNDS.MAX_MEMORY_INDEX);
  }
  if (state.state.archived_tool_runs.length > BOUNDS.MAX_RECENT_TOOL_RUNS * 3) {
    state.state.archived_tool_runs = state.state.archived_tool_runs.slice(-BOUNDS.MAX_RECENT_TOOL_RUNS * 3);
  }
}
