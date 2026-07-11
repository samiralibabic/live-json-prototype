import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const { resetState, loadState } = await import('../src/state.js');
const { applyOps } = await import('../src/applyOps.js');
const { validateModelOutput } = await import('../src/validate.js');

try {
  await resetState();
  const state = await loadState();

  assert.equal(state.schema_version, 2);
  assert.ok(state.state.working_self && typeof state.state.working_self === 'object');
  assert.ok(Array.isArray(state.state.recent_conversation));
  assert.ok(Array.isArray(state.state.memory_index));
  assert.ok(Array.isArray(state.state.deep_memory));
  assert.ok(Array.isArray(state.state.recent_tool_runs));
  assert.ok(Array.isArray(state.state.archived_tool_runs));
  assert.ok(Array.isArray(state.state.compactions));

  const stateWithConv = JSON.parse(JSON.stringify(state));
  stateWithConv.state.recent_conversation = [
    { id: 'u_0001', role: 'user', ts: '2026-01-01T00:00:00Z', text: 'hello' },
    { id: 'a_0002', role: 'assistant', ts: '2026-01-01T00:00:01Z', text: 'hi there' }
  ];
  const applied = applyOps(stateWithConv, [
    {
      op: 'update_working_self',
      changes: { active_topics: ['testing'], open_loops: ['check ops work'] }
    }
  ]);
  assert.deepEqual(applied.state.working_self.active_topics, ['testing']);
  assert.deepEqual(applied.state.working_self.open_loops, ['check ops work']);

  const validated = validateModelOutput({
    mode: 'assistant',
    recall_ids: [],
    reason: '',
    tool_call: { name: 'list_files', args: { path: '.', query: '', diff: '' } },
    assistant_message: 'Hello world',
    next_working_self: {
      active_topics: [],
      open_loops: [],
      user_model: { preferences: [], goals: [], traits: [] },
      affect_model: { user_emotion_estimate: 0, relationship_depth: 0.1 },
      current_goal: '',
      active_tool_goal: '',
      active_policies: [],
      working_beliefs: []
    },
    ops: [{ op: 'update_working_self', changes: { active_topics: ['tested'] } }]
  });
  assert.equal(validated.type, 'assistant');
  assert.equal(validated.assistant_message, 'Hello world');
  assert.deepEqual(validated.ops[0].op, 'update_working_self');

  const recall = validateModelOutput({
    mode: 'recall_plan',
    recall_ids: ['d_0001', 'd_0002'],
    reason: 'These are relevant',
    tool_call: { name: 'list_files', args: { path: '.', query: '', diff: '' } },
    assistant_message: '',
    next_working_self: { active_topics: [], open_loops: [], user_model: { preferences: [], goals: [], traits: [] }, affect_model: { user_emotion_estimate: 0, relationship_depth: 0.1 }, current_goal: '', active_tool_goal: '', active_policies: [], working_beliefs: [] },
    ops: []
  });
  assert.equal(recall.type, 'recall_plan');
  assert.deepEqual(recall.recall_ids, ['d_0001', 'd_0002']);

  console.log('smoke test passed');
} finally {
  try {
    await fs.unlink(new URL('../data/conversations/smoke-test.json', import.meta.url));
  } catch {
    // ignore cleanup failures
  }
}
