import { OP_VALUES, STABILITY_VALUES, STATUS_VALUES, TOOL_NAMES } from './constants.js';

function isPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

function validateOp(op) {
  if (!isPlainObject(op)) throw new Error('Every op must be an object.');
  if (!OP_VALUES.includes(op.op)) throw new Error(`Unsupported op: ${op.op}`);
  return op;
}

function validateToolCall(toolCall) {
  if (!isPlainObject(toolCall)) throw new Error('tool_call must be an object.');
  const name = toolCall.name;
  if (!TOOL_NAMES.includes(name)) throw new Error(`Unsupported tool call: ${name}`);
  const argsRaw = isPlainObject(toolCall.args) ? toolCall.args : {};
  let normalizedPath = argsRaw.path;
  if (typeof normalizedPath === 'string' && !normalizedPath.trim()) {
    normalizedPath = (name === 'list_files' || name === 'search_code') ? '.' : null;
  }
  const args = {
    path: normalizedPath ?? (name === 'list_files' || name === 'search_code' ? '.' : null),
    query: argsRaw.query ?? null,
    diff: argsRaw.diff ?? null
  };

  if (name === 'read_file' || name === 'list_files') {
    if (typeof args.path !== 'string' || !args.path.trim()) {
      throw new Error(`${name} requires args.path`);
    }
  }
  if (name === 'search_code') {
    if (typeof args.query !== 'string' || !args.query.trim()) {
      throw new Error('search_code requires args.query');
    }
  }
  if (name === 'apply_patch') {
    if (typeof args.path !== 'string' || !args.path.trim()) {
      throw new Error('apply_patch requires args.path');
    }
    if (typeof args.diff !== 'string' || !args.diff.trim()) {
      throw new Error('apply_patch requires args.diff');
    }
  }
  if (name === 'run_smoke_test' || name === 'rollback_last_good') {
    if (args.path !== null || args.query !== null || args.diff !== null) {
      throw new Error(`${name} does not accept args`);
    }
  }
  return { name, args };
}

export function validateModelOutput(output) {
  if (!isPlainObject(output)) throw new Error('Model output must be an object.');

  const mode = output.mode;
  if (!mode) throw new Error('mode is required.');

  if (mode === 'tool') {
    if (!output.tool_call) throw new Error('mode=tool requires tool_call.');
    return { type: 'tool', tool_call: validateToolCall(output.tool_call) };
  }

  if (mode === 'recall_plan') {
    if (!Array.isArray(output.recall_ids)) throw new Error('recall_plan requires recall_ids[].');
    return {
      type: 'recall_plan',
      recall_ids: output.recall_ids.filter((id) => typeof id === 'string' && id.trim()),
      reason: typeof output.reason === 'string' ? output.reason : null
    };
  }

  if (mode === 'assistant') {
    if (typeof output.assistant_message !== 'string' || !output.assistant_message.trim()) {
      throw new Error('assistant mode requires assistant_message.');
    }
    const trimmed = output.assistant_message.trim();
    if (trimmed.startsWith('{') && trimmed.includes('"mode"')) {
      throw new Error('assistant_message appears to contain protocol JSON instead of natural language.');
    }
    let rawOps = output.ops;
    if (isPlainObject(rawOps) && typeof rawOps.op === 'string') rawOps = [rawOps];
    if (!Array.isArray(rawOps)) rawOps = [];
    const ops = rawOps.map(validateOp);
    return {
      type: 'assistant',
      assistant_message: trimmed,
      next_working_self: isPlainObject(output.next_working_self) ? output.next_working_self : null,
      ops
    };
  }

  throw new Error(`Unsupported mode: ${mode}`);
}

export function validateOpsAgainstState(ops, state) {
  const memoryIndexIds = new Set(state.state.memory_index.map((item) => item.id));
  const deepMemoryIds = new Set(state.state.deep_memory.map((item) => item.id));
  const recentConvIds = new Set(state.state.recent_conversation.map((item) => item.id));

  for (const op of ops) {
    if (op.op === 'drop_memory_index_entry') {
      if (!Array.isArray(op.ids)) throw new Error('drop_memory_index_entry requires ids[].');
      for (const id of op.ids) {
        if (!memoryIndexIds.has(id)) throw new Error(`Unknown memory_index id: ${id}`);
      }
    }
    if (op.op === 'drop_deep_memory_entry') {
      if (!Array.isArray(op.ids)) throw new Error('drop_deep_memory_entry requires ids[].');
      for (const id of op.ids) {
        if (!deepMemoryIds.has(id)) throw new Error(`Unknown deep_memory id: ${id}`);
      }
    }
    if (op.op === 'archive_to_deep_memory') {
      if (!Array.isArray(op.ids)) throw new Error('archive_to_deep_memory requires ids[].');
      for (const id of op.ids) {
        if (!recentConvIds.has(id)) throw new Error(`Unknown recent_conversation id: ${id}`);
      }
    }
  }
}
