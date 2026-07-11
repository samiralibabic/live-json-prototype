import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOUNDS, SCHEMA_VERSION, STATE_FILE } from './constants.js';
import { nowIso } from './utils.js';

const STATE_FILE_PATH = fileURLToPath(STATE_FILE);
const STATE_DIR = path.dirname(STATE_FILE_PATH);
const SNAPSHOT_ROOT = path.resolve(STATE_DIR, '../snapshots/state');
const MAX_STATE_BYTES = 5 * 1024 * 1024;

export function createInitialState() {
  return {
    schema_version: SCHEMA_VERSION,
    conversation_id: 'default',
    updated_at: nowIso(),
    state: {
      working_self: {
        active_topics: [],
        open_loops: [],
        user_model: {
          preferences: [],
          goals: [],
          traits: []
        },
        affect_model: {
          user_emotion_estimate: 0,
          relationship_depth: 0.1
        },
        current_goal: null,
        active_tool_goal: null,
        active_policies: [],
        working_beliefs: []
      },
      recent_conversation: [],
      memory_index: [],
      deep_memory: [],
      recent_tool_runs: [],
      archived_tool_runs: [],
      compactions: []
    }
  };
}

function allIds(state) {
  const ids = new Set();
  for (const item of state.recent_conversation) {
    if (item?.id) ids.add(item.id);
  }
  for (const item of state.memory_index) {
    if (item?.id) ids.add(item.id);
  }
  for (const item of state.deep_memory) {
    if (item?.id) ids.add(item.id);
  }
  for (const item of state.recent_tool_runs) {
    if (item?.id) ids.add(item.id);
  }
  for (const item of state.archived_tool_runs) {
    if (item?.id) ids.add(item.id);
  }
  return ids;
}

function hydrateState(raw) {
  if (!raw || typeof raw !== 'object') {
    return createInitialState();
  }
  if (!raw.state || typeof raw.state !== 'object') {
    raw.state = createInitialState().state;
    return raw;
  }
  const s = raw.state;

  if (!s.working_self || typeof s.working_self !== 'object') {
    s.working_self = createInitialState().state.working_self;
  }
  const ws = s.working_self;
  if (!Array.isArray(ws.active_topics)) ws.active_topics = [];
  if (!Array.isArray(ws.open_loops)) ws.open_loops = [];
  if (!ws.user_model || typeof ws.user_model !== 'object') ws.user_model = { preferences: [], goals: [], traits: [] };
  if (!Array.isArray(ws.user_model.preferences)) ws.user_model.preferences = [];
  if (!Array.isArray(ws.user_model.goals)) ws.user_model.goals = [];
  if (!Array.isArray(ws.user_model.traits)) ws.user_model.traits = [];
  if (!ws.affect_model || typeof ws.affect_model !== 'object') ws.affect_model = { user_emotion_estimate: 0, relationship_depth: 0.1 };
  if (!('current_goal' in ws)) ws.current_goal = null;
  if (!('active_tool_goal' in ws)) ws.active_tool_goal = null;
  if (!Array.isArray(ws.active_policies)) ws.active_policies = [];
  if (!Array.isArray(ws.working_beliefs)) ws.working_beliefs = [];

  if (!Array.isArray(s.recent_conversation)) s.recent_conversation = [];
  if (!Array.isArray(s.memory_index)) s.memory_index = [];
  if (!Array.isArray(s.deep_memory)) s.deep_memory = [];
  if (!Array.isArray(s.recent_tool_runs)) s.recent_tool_runs = [];
  if (!Array.isArray(s.archived_tool_runs)) s.archived_tool_runs = [];
  if (!Array.isArray(s.compactions)) s.compactions = [];

  return raw;
}

function validateStateInvariant(currentState, nextState, options = {}) {
  if (!nextState || typeof nextState !== 'object' || Array.isArray(nextState)) {
    throw new Error('state must be a plain object.');
  }
  if (!nextState.working_self || typeof nextState.working_self !== 'object') {
    throw new Error('state.working_self must be an object.');
  }
  if (!Array.isArray(nextState.recent_conversation)) {
    throw new Error('state.recent_conversation must be an array.');
  }
  if (!Array.isArray(nextState.memory_index)) {
    throw new Error('state.memory_index must be an array.');
  }
  if (!Array.isArray(nextState.deep_memory)) {
    throw new Error('state.deep_memory must be an array.');
  }
  if (!Array.isArray(nextState.recent_tool_runs)) {
    throw new Error('state.recent_tool_runs must be an array.');
  }
  if (!Array.isArray(nextState.archived_tool_runs)) {
    throw new Error('state.archived_tool_runs must be an array.');
  }
  if (!Array.isArray(nextState.compactions)) {
    throw new Error('state.compactions must be an array.');
  }

  const ids = new Set();
  for (const item of nextState.recent_conversation) {
    if (!item || typeof item !== 'object') throw new Error('recent_conversation items must be objects.');
    if (typeof item.id !== 'string' || !item.id) throw new Error('recent_conversation items need non-empty id.');
    if (ids.has(item.id)) throw new Error(`Duplicate id: ${item.id}`);
    ids.add(item.id);
  }
  for (const item of nextState.memory_index) {
    if (!item || typeof item !== 'object') throw new Error('memory_index items must be objects.');
    if (typeof item.id !== 'string' || !item.id) throw new Error('memory_index items need non-empty id.');
    if (ids.has(item.id)) throw new Error(`Duplicate id: ${item.id}`);
    ids.add(item.id);
  }
  for (const item of nextState.deep_memory) {
    if (!item || typeof item !== 'object') throw new Error('deep_memory items must be objects.');
    if (typeof item.id !== 'string' || !item.id) throw new Error('deep_memory items need non-empty id.');
    if (ids.has(item.id)) throw new Error(`Duplicate id: ${item.id}`);
    ids.add(item.id);
  }
  for (const item of nextState.recent_tool_runs) {
    if (!item || typeof item !== 'object') throw new Error('recent_tool_runs items must be objects.');
    if (typeof item.id !== 'string' || !item.id) throw new Error('recent_tool_runs items need non-empty id.');
    if (ids.has(item.id)) throw new Error(`Duplicate id: ${item.id}`);
    ids.add(item.id);
  }
  for (const item of nextState.archived_tool_runs) {
    if (!item || typeof item !== 'object') throw new Error('archived_tool_runs items must be objects.');
    if (typeof item.id !== 'string' || !item.id) throw new Error('archived_tool_runs items need non-empty id.');
    if (ids.has(item.id)) throw new Error(`Duplicate id: ${item.id}`);
    ids.add(item.id);
  }

  const expectedNewestUserId = options.expected_newest_user_id;
  if (expectedNewestUserId) {
    const exists = nextState.recent_conversation.some(
      (item) => item?.id === expectedNewestUserId && item?.role === 'user'
    );
    if (!exists) {
      throw new Error(`Newest user turn cannot disappear: ${expectedNewestUserId}`);
    }
  }

  const expectedToolRunIds = Array.isArray(options.expected_tool_run_ids)
    ? options.expected_tool_run_ids.filter(Boolean)
    : [];
  if (expectedToolRunIds.length > 0) {
    const toolIdSet = new Set(nextState.recent_tool_runs.map((r) => r?.id).filter(Boolean));
    for (const id of expectedToolRunIds) {
      if (!toolIdSet.has(id)) {
        throw new Error(`Current-turn tool_run cannot disappear: ${id}`);
      }
    }
  }
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeForegroundState(currentState, proposed) {
  const src = (proposed && typeof proposed === 'object' && !Array.isArray(proposed)) ? proposed : {};

  return {
    working_self: (src.working_self && typeof src.working_self === 'object')
      ? src.working_self
      : cloneJson(currentState.working_self),
    recent_conversation: Array.isArray(src.recent_conversation)
      ? src.recent_conversation
      : cloneJson(currentState.recent_conversation),
    memory_index: Array.isArray(src.memory_index)
      ? src.memory_index
      : cloneJson(currentState.memory_index),
    recent_tool_runs: Array.isArray(src.recent_tool_runs)
      ? src.recent_tool_runs
      : cloneJson(currentState.recent_tool_runs),
    archived_tool_runs: Array.isArray(src.archived_tool_runs)
      ? src.archived_tool_runs
      : cloneJson(currentState.archived_tool_runs),
    compactions: Array.isArray(src.compactions)
      ? src.compactions
      : cloneJson(currentState.compactions),
    deep_memory: Array.isArray(src.deep_memory)
      ? src.deep_memory
      : cloneJson(currentState.deep_memory)
  };
}

async function writeJsonAtomic(filePath, value) {
  const payload = JSON.stringify(value, null, 2);
  if (Buffer.byteLength(payload, 'utf8') > MAX_STATE_BYTES) {
    throw new Error('Refusing to save oversized state file.');
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = path.join(path.dirname(filePath), `.tmp-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  await fs.writeFile(tempPath, payload, 'utf8');
  await fs.rename(tempPath, filePath);
}

async function snapshotCurrentFile(rawText) {
  await fs.mkdir(SNAPSHOT_ROOT, { recursive: true });
  const id = nowIso().replace(/[:.]/g, '-');
  const dir = path.join(SNAPSHOT_ROOT, id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'default.json'), rawText, 'utf8');
  await fs.writeFile(path.join(dir, 'meta.json'), JSON.stringify({ ts: nowIso() }, null, 2), 'utf8');
  return id;
}

export async function ensureStateFile() {
  try {
    await fs.access(STATE_FILE);
  } catch {
    await saveState(createInitialState());
  }
}

export async function loadState() {
  await ensureStateFile();
  const raw = await fs.readFile(STATE_FILE, 'utf8');
  return hydrateState(JSON.parse(raw));
}

export async function saveState(state) {
  state.updated_at = nowIso();
  await writeJsonAtomic(STATE_FILE_PATH, state);
}

export async function saveModelState(nextState, options = {}) {
  await ensureStateFile();
  const rawCurrent = await fs.readFile(STATE_FILE, 'utf8');
  const currentFile = hydrateState(JSON.parse(rawCurrent));

  const nextFile = {
    ...currentFile,
    updated_at: nowIso(),
    state: normalizeForegroundState(currentFile.state, nextState)
  };

  validateStateInvariant(currentFile.state, nextFile.state, options);
  await snapshotCurrentFile(rawCurrent);
  await writeJsonAtomic(STATE_FILE_PATH, nextFile);
  return hydrateState(nextFile);
}

export async function resetState() {
  const state = createInitialState();
  await saveState(state);
  return state;
}
