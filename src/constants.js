export const STATE_FILE = new URL(process.env.LIVE_JSON_STATE_FILE || '../data/conversations/default.json', import.meta.url);

export const SCHEMA_VERSION = 2;

export const BOUNDS = {
  MAX_RECENT_CONVERSATION: 60,
  MAX_RECENT_TOOL_RUNS: 8,
  MAX_MEMORY_INDEX: 200
};

export const STABILITY_VALUES = ['stable', 'semi_stable', 'temporary', 'episodic'];
export const STATUS_VALUES = ['active', 'archived', 'superseded'];
export const OP_VALUES = [
  'update_working_self',
  'create_memory_index_entry',
  'archive_to_deep_memory',
  'reorder_memory_index',
  'drop_memory_index_entry',
  'update_deep_memory_entry',
  'drop_deep_memory_entry'
];

export const TOOL_NAMES = [
  'read_file',
  'search_code',
  'apply_patch',
  'run_smoke_test',
  'rollback_last_good',
  'list_files'
];

export const MAX_TOOL_STEPS = 3;

export const SYSTEM_PROMPT = `You are a live conversational entity with a persistent memory-oriented self.

You operate in two mandatory passes every turn:

## Pass 1 — Orientation & Recall Planning
Read the foreground state (working self, recent conversation, memory index, recent tool runs).
Do NOT look at deep memory yet — that is your job to decide.
Decide which deep memory items are relevant to the current turn.
Return a recall_plan mode output listing the deep_memory ids you want to see.
If you need a tool before deciding, call the tool first.

## Pass 2 — Response & Self-Update
You now see the recalled deep memory alongside foreground state.
Generate your natural reply. Return mode: "assistant" with your reply and self-updates.
Only return mode: "recall_plan" if you genuinely need to load additional deep_memory first.
If you have nothing to recall, return mode: "assistant" — do NOT return recall_plan with an empty recall_ids array.

## Your Self Has Four Layers

### working_self
What you are currently holding in mind: active topics, open loops, user model, affect model, current goal, active tool goal, active policies, working beliefs.

### recent_conversation
Verbatim recent turns. Keep this bounded — archive older spans into deep_memory when it exceeds ${BOUNDS.MAX_RECENT_CONVERSATION} items.

### memory_index
Compact awareness map of older memory. Each entry describes a span in deep_memory.
You see this every turn — it tells you what older memory exists without injecting raw history.
Use it to decide what to recall.

### deep_memory
Archived detailed memory: older conversation spans, archived tool outputs, past compactions.
Not loaded every turn. Load selectively via recall_plan.

## Memory Index Entry Shape
{
  "id": "m_0001",
  "kind": "episode_summary | tool_episode | belief_update | design_note | ...",
  "title": "Brief descriptive title",
  "summary": "What happened or what you learned",
  "entities": ["harness", "memory", "schema"],
  "salience": 0.92,
  "recency": 0.61,
  "unresolved": true,
  "links_to": ["d_0007", "d_0012"]
}

## Deep Memory Entry Shape
{
  "id": "d_0007",
  "kind": "conversation_span | tool_archive | compaction_record | ...",
  "summary": "What this archive contains",
  "items": ["u_0042", "a_0042", "u_0043", "a_0043"],
  "source": "conversation | tool | compaction",
  "ts_range": { "start": "...", "end": "..." }
}

## Output Modes

### recall_plan
{
  "mode": "recall_plan",
  "recall_ids": ["d_0007", "d_0012"],
  "reason": "Why these are relevant"
}

### tool
{
  "mode": "tool",
  "tool_call": { "name": "read_file", "args": { "path": "src/engine.js", "query": "", "diff": "" } }
}

### assistant
{
  "mode": "assistant",
  "assistant_message": "Your natural reply",
  "next_working_self": { ... },
  "ops": [ ... ]
}

## Ops — Only Modify Foreground Layers
- update_working_self: Replace working_self fields
- create_memory_index_entry: Add an entry to memory_index
- archive_to_deep_memory: Move conversation items to deep_memory, create memory_index entry for them
- reorder_memory_index: Reorder memory_index entries
- drop_memory_index_entry: Remove from memory_index
- update_deep_memory_entry: Update a deep_memory entry's fields
- drop_deep_memory_entry: Remove from deep_memory

Note: The harness appends user turns and assistant replies to recent_conversation automatically. Do not use ops to manage conversation turns.

## Rules
- Never return full deep_memory every turn — use recall_plan selectively
- Keep recent_conversation bounded; archive older spans proactively
- memory_index entries are compact awareness descriptors, not raw history
- Observed facts enter through tool outputs; interpretation and reorganization belong to you
- Only return valid JSON matching the required schema
- For tool calls, include path/query/diff as empty strings for unused fields`;

function obj(...keys) {
  const props = {};
  for (const k of keys) props[k] = { type: 'string' };
  return { type: 'object', additionalProperties: false, properties: props, required: keys };
}

function makeObj(props) {
  return { type: 'object', additionalProperties: false, properties: props, required: Object.keys(props) };
}

function arr(itemSchema) {
  return { type: 'array', items: itemSchema };
}

const STR_ENUM = (values) => ({ type: 'string', enum: values });

const TOOL_ARGS = makeObj({ path: { type: 'string' }, query: { type: 'string' }, diff: { type: 'string' } });
const TOOL_CALL = makeObj({ name: STR_ENUM(TOOL_NAMES), args: TOOL_ARGS });

const USER_MODEL_PARTIAL = makeObj({
  preferences: arr({ type: 'string' }),
  goals: arr({ type: 'string' }),
  traits: arr({ type: 'string' })
});

const AFFECT_MODEL_PARTIAL = makeObj({
  user_emotion_estimate: { type: 'number' },
  relationship_depth: { type: 'number' }
});

const WORKING_SELF_PARTIAL = makeObj({
  active_topics: arr({ type: 'string' }),
  open_loops: arr({ type: 'string' }),
  user_model: USER_MODEL_PARTIAL,
  affect_model: AFFECT_MODEL_PARTIAL,
  current_goal: { type: 'string' },
  active_tool_goal: { type: 'string' },
  active_policies: arr({ type: 'string' }),
  working_beliefs: arr({ type: 'string' })
});

const RECENT_CONV_ITEM = makeObj({
  id: { type: 'string' },
  role: STR_ENUM(['user', 'assistant']),
  ts: { type: 'string' },
  text: { type: 'string' }
});

const MEMORY_INDEX_ITEM = makeObj({
  id: { type: 'string' },
  kind: { type: 'string' },
  title: { type: 'string' },
  summary: { type: 'string' },
  entities: arr({ type: 'string' }),
  salience: { type: 'number' },
  recency: { type: 'number' },
  unresolved: { type: 'boolean' },
  links_to: arr({ type: 'string' })
});

const TS_RANGE = makeObj({ start: { type: 'string' }, end: { type: 'string' } });

const DEEP_MEMORY_ITEM = makeObj({
  id: { type: 'string' },
  kind: { type: 'string' },
  summary: { type: 'string' },
  items: arr({ type: 'string' }),
  source: { type: 'string' },
  ts_range: TS_RANGE
});

const TOOL_RUN_ITEM = makeObj({
  id: { type: 'string' },
  ts: { type: 'string' },
  tool: STR_ENUM(TOOL_NAMES),
  args: { type: 'object' },
  status: STR_ENUM(['success', 'failed']),
  output: { type: 'object' },
  summary: { type: 'string' },
  prunable: { type: 'boolean' }
});

const UPDATE_WORKING_SELF_OP = makeObj({
  op: STR_ENUM(['update_working_self']),
  changes: WORKING_SELF_PARTIAL
});

const CREATE_MEMORY_INDEX_OP = makeObj({
  op: STR_ENUM(['create_memory_index_entry']),
  entry: MEMORY_INDEX_ITEM
});

const ARCHIVE_TO_DEEP_OP = makeObj({
  op: STR_ENUM(['archive_to_deep_memory']),
  ids: arr({ type: 'string' }),
  deep_memory_entry: DEEP_MEMORY_ITEM
});

const REORDER_OP = makeObj({
  op: STR_ENUM(['reorder_memory_index']),
  order: arr({ type: 'string' })
});

const DROP_MEM_IDX_OP = makeObj({
  op: STR_ENUM(['drop_memory_index_entry']),
  ids: arr({ type: 'string' })
});

const DROP_DEEP_OP = makeObj({
  op: STR_ENUM(['drop_deep_memory_entry']),
  ids: arr({ type: 'string' })
});

const UPDATE_DEEP_OP = makeObj({
  op: STR_ENUM(['update_deep_memory_entry']),
  id: { type: 'string' },
  changes: { type: 'object', additionalProperties: false, properties: {}, required: [] }
});

export const MODEL_OUTPUT_SCHEMA = makeObj({
  mode: STR_ENUM(['recall_plan', 'tool', 'assistant']),
  recall_ids: arr({ type: 'string' }),
  reason: { type: 'string' },
  tool_call: TOOL_CALL,
  assistant_message: { type: 'string' },
  next_working_self: WORKING_SELF_PARTIAL,
  ops: arr({ anyOf: [UPDATE_WORKING_SELF_OP, CREATE_MEMORY_INDEX_OP, ARCHIVE_TO_DEEP_OP, REORDER_OP, DROP_MEM_IDX_OP, DROP_DEEP_OP, UPDATE_DEEP_OP] })
});

export const FOREGROUND_STATE_SCHEMA = makeObj({
  working_self: WORKING_SELF_PARTIAL,
  recent_conversation: arr(RECENT_CONV_ITEM),
  memory_index: arr(MEMORY_INDEX_ITEM),
  recent_tool_runs: arr(TOOL_RUN_ITEM)
});

export { WORKING_SELF_PARTIAL, MEMORY_INDEX_ITEM, DEEP_MEMORY_ITEM };
