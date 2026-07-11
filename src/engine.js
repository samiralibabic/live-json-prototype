import { applyOps, boundForegroundState } from './applyOps.js';
import { MAX_TOOL_STEPS } from './constants.js';
import { runOpenAIModel, runResponsePass } from './openaiModel.js';
import { loadState, saveModelState } from './state.js';
import { nowIso, nextId } from './utils.js';
import { validateModelOutput, validateOpsAgainstState } from './validate.js';
import { runToolCall } from '../kernel/patch.js';

export async function runTurn(userText) {
  let state = await loadState();
  const ts = nowIso();
  const incomingId = nextId(state, 'u');

  const incoming = { role: 'user', ts, text: userText };

  state.state.recent_conversation.push({
    id: incomingId,
    role: 'user',
    ts,
    text: userText
  });

  boundForegroundState(state);

  const tool_context = [];
  const turn_tool_run_ids = [];

  function nextToolRunId(currentState) {
    return nextId(currentState, 't');
  }

  function summarizeToolRun(toolCall, result) {
    const name = toolCall?.name || 'tool';
    return result?.ok ? `${name} completed successfully` : `${name} failed`;
  }

  let orientationOutput = null;

  for (let step = 0; step <= MAX_TOOL_STEPS; step += 1) {
    const rawOutput = await runOpenAIModel({
      state,
      incoming,
      incoming_id: incomingId,
      tool_context,
      recalled_deep_memory: []
    });

    const validated = validateModelOutput(rawOutput);

    if (validated.type === 'recall_plan') {
      orientationOutput = validated;
      break;
    }

    if (validated.type === 'tool') {
      let result;
      try {
        result = await runToolCall(validated.tool_call);
      } catch (error) {
        result = { ok: false, message: error.message };
      }
      tool_context.push({ tool_call: validated.tool_call, result });

      const toolRun = {
        id: nextToolRunId(state),
        ts: nowIso(),
        tool: validated.tool_call.name,
        args: validated.tool_call.args,
        status: result?.ok ? 'success' : 'failed',
        output: result,
        summary: summarizeToolRun(validated.tool_call, result),
        prunable: false
      };
      state.state.recent_tool_runs.push(toolRun);
      turn_tool_run_ids.push(toolRun.id);
      state.state.working_self.active_tool_goal = userText;
      continue;
    }

    if (validated.type === 'assistant') {
      orientationOutput = validated;
      break;
    }
  }

  if (!orientationOutput) {
    throw new Error('Orientation pass produced no output.');
  }

  let recalledDeepMemory = [];

  if (orientationOutput.type === 'recall_plan' && orientationOutput.recall_ids.length > 0) {
    const recallSet = new Set(orientationOutput.recall_ids);
    recalledDeepMemory = state.state.deep_memory.filter((item) => recallSet.has(item.id));
  }

  if (orientationOutput.type === 'assistant') {
    let nextStateObj = state;

    if (orientationOutput.ops.length > 0) {
      validateOpsAgainstState(orientationOutput.ops, state);
      nextStateObj = applyOps(state, orientationOutput.ops);
    }

    if (orientationOutput.next_working_self) {
      nextStateObj.state.working_self = {
        ...nextStateObj.state.working_self,
        ...orientationOutput.next_working_self
      };
    }

    const lastItem = nextStateObj.state.recent_conversation.at(-1);
    if (!lastItem || lastItem.role !== 'assistant' || lastItem.text !== orientationOutput.assistant_message) {
      nextStateObj.state.recent_conversation.push({
        id: nextId(nextStateObj, 'a'),
        role: 'assistant',
        ts: nowIso(),
        text: orientationOutput.assistant_message
      });
    }

    boundForegroundState(nextStateObj);

    const saved = await saveModelState(nextStateObj.state, {
      expected_newest_user_id: incomingId,
      expected_tool_run_ids: turn_tool_run_ids
    });

    return {
      assistant_message: orientationOutput.assistant_message,
      output: orientationOutput,
      tool_context,
      state: saved
    };
  }

  if (orientationOutput.type === 'recall_plan') {
    let responseOutput = null;

    for (let step = 0; step <= MAX_TOOL_STEPS; step += 1) {
      const rawOutput = await runResponsePass({
        state,
        incoming,
        incoming_id: incomingId,
        recalled_deep_memory: recalledDeepMemory,
        tool_context
      });

      const validated = validateModelOutput(rawOutput);

      if (validated.type === 'tool') {
        let result;
        try {
          result = await runToolCall(validated.tool_call);
        } catch (error) {
          result = { ok: false, message: error.message };
        }
        tool_context.push({ tool_call: validated.tool_call, result });

        const toolRun = {
          id: nextToolRunId(state),
          ts: nowIso(),
          tool: validated.tool_call.name,
          args: validated.tool_call.args,
          status: result?.ok ? 'success' : 'failed',
          output: result,
          summary: summarizeToolRun(validated.tool_call, result),
          prunable: false
        };
        state.state.recent_tool_runs.push(toolRun);
        turn_tool_run_ids.push(toolRun.id);
        state.state.working_self.active_tool_goal = userText;
        continue;
      }

      if (validated.type === 'recall_plan') {
        const newRecallSet = new Set(validated.recall_ids || []);
        if (newRecallSet.size === 0) {
          continue;
        }
        const additional = state.state.deep_memory.filter(
          (item) => newRecallSet.has(item.id) && !recalledDeepMemory.find((r) => r.id === item.id)
        );
        recalledDeepMemory = [...recalledDeepMemory, ...additional];
        continue;
      }

      if (validated.type === 'assistant') {
        responseOutput = validated;
        break;
      }
    }

    if (!responseOutput) {
      throw new Error('Response pass produced no assistant output.');
    }

    let nextStateObj = state;

    if (responseOutput.ops.length > 0) {
      validateOpsAgainstState(responseOutput.ops, state);
      nextStateObj = applyOps(state, responseOutput.ops);
    }

    if (responseOutput.next_working_self) {
      nextStateObj.state.working_self = {
        ...nextStateObj.state.working_self,
        ...responseOutput.next_working_self
      };
    }

    const lastRespItem = nextStateObj.state.recent_conversation.at(-1);
    if (!lastRespItem || lastRespItem.role !== 'assistant' || lastRespItem.text !== responseOutput.assistant_message) {
      nextStateObj.state.recent_conversation.push({
        id: nextId(nextStateObj, 'a'),
        role: 'assistant',
        ts: nowIso(),
        text: responseOutput.assistant_message
      });
    }

    boundForegroundState(nextStateObj);

    const saved = await saveModelState(nextStateObj.state, {
      expected_newest_user_id: incomingId,
      expected_tool_run_ids: turn_tool_run_ids
    });

    return {
      assistant_message: responseOutput.assistant_message,
      output: responseOutput,
      tool_context,
      state: saved
    };
  }

  throw new Error('Unreachable: orientation output had unknown type.');
}
