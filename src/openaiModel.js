import { MODEL_OUTPUT_SCHEMA, SYSTEM_PROMPT } from './constants.js';
import fs from 'node:fs/promises';

const LOG_FILE = '/tmp/openai_calls.log';

function logEvent(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  fs.appendFile(LOG_FILE, line).catch(() => {});
}

function getEnv(name, fallback = '') {
  return process.env[name] || fallback;
}

function extractJsonText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const textPart = content.find((part) => typeof part?.text === 'string');
    if (textPart) return textPart.text;
  }
  return '';
}

function extractFirstJsonObject(rawText) {
  const text = typeof rawText === 'string' ? rawText : '';
  const start = text.indexOf('{');
  if (start < 0) {
    return {
      ok: false,
      leading: text,
      jsonText: '',
      trailing: ''
    };
  }

  let inString = false;
  let escaped = false;
  let depth = 0;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      depth += 1;
      continue;
    }

    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          ok: true,
          leading: text.slice(0, start),
          jsonText: text.slice(start, i + 1),
          trailing: text.slice(i + 1)
        };
      }
    }
  }

  return {
    ok: false,
    leading: text.slice(0, start),
    jsonText: text.slice(start),
    trailing: ''
  };
}

function parseModelJson(rawText) {
  const picked = extractFirstJsonObject(rawText);
  if (!picked.ok) {
    throw new Error('No complete JSON object found in model response.');
  }
  let value;
  try {
    value = JSON.parse(picked.jsonText);
  } catch (error) {
    throw new Error(`Invalid JSON object: ${error.message}`);
  }
  return {
    value,
    leading: picked.leading,
    trailing: picked.trailing
  };
}

function looksLikeProtocolJsonMessage(message) {
  if (typeof message !== 'string') return false;
  const trimmed = message.trim();
  return trimmed.startsWith('{') && trimmed.includes('"mode"') && (trimmed.includes('"tool_call"') || trimmed.includes('"ops"'));
}

function buildPayload(model, systemMessage, userContent) {
  return {
    model,
    messages: [
      { role: 'developer', content: systemMessage },
      { role: 'user', content: userContent }
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'model_output',
        strict: true,
        schema: MODEL_OUTPUT_SCHEMA
      }
    },
    temperature: 0.4
  };
}

async function requestModelJson({ apiKey, model, userContent, stage, allowedModes }) {
  const maxAttempts = 2;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const retrySuffix = attempt === 1
      ? ''
      : '\n\nCRITICAL RETRY: Return exactly one JSON object only. No preface, no suffix, no duplicate objects.';

    const payload = buildPayload(model, `${SYSTEM_PROMPT}${retrySuffix}`, userContent);
    logEvent(`${stage}_REQUEST attempt=${attempt} model=${model} system_len=${(SYSTEM_PROMPT + retrySuffix).length} user_len=${userContent.length}`);

    try {
      const apiResponse = await callAPI(apiKey, payload);
      const rawText = extractJsonText(apiResponse);
      const preview = rawText.replace(/\s+/g, ' ').slice(0, 120);
      logEvent(`${stage}_RESPONSE_OK attempt=${attempt} len=${rawText.length} preview=${preview}`);

      const parsed = parseModelJson(rawText);
      const leading = parsed.leading.trim();
      const trailing = parsed.trailing.trim();
      if (leading || trailing) {
        logEvent(`${stage}_EXTRA_TEXT attempt=${attempt} leading_len=${leading.length} trailing_len=${trailing.length}`);
      }

      const mode = parsed.value?.mode;
      if (!allowedModes.has(mode)) {
        throw new Error(`Unexpected mode for ${stage}: ${String(mode)}`);
      }
      if (mode === 'assistant' && looksLikeProtocolJsonMessage(parsed.value?.assistant_message)) {
        throw new Error('assistant_message contains protocol JSON.');
      }

      logEvent(`${stage}_PARSE_OK attempt=${attempt} mode=${mode}`);
      return parsed.value;
    } catch (error) {
      lastError = error;
      logEvent(`${stage}_PARSE_FAIL attempt=${attempt} error=${error.message}`);
    }
  }

  throw lastError || new Error(`${stage} parsing failed.`);
}

export async function runOpenAIModel({ state, incoming, incoming_id, tool_context = [], recalled_deep_memory = [] }) {
  const apiKey = getEnv('OPENAI_API_KEY');
  const model = getEnv('OPENAI_MODEL');

  if (!apiKey) throw new Error('OPENAI_API_KEY is not set.');
  if (!model) throw new Error('OPENAI_MODEL is not set.');

  const s = state.state;
  const orientationContext = {
    incoming_id,
    incoming,
    working_self: s.working_self,
    recent_conversation: s.recent_conversation,
    memory_index: s.memory_index,
    recent_tool_runs: s.recent_tool_runs,
    tool_context
  };

  const orientationUser = JSON.stringify(orientationContext);
  const orientation = await requestModelJson({
    apiKey,
    model,
    userContent: orientationUser,
    stage: 'ORIENTATION',
    allowedModes: new Set(['recall_plan', 'tool', 'assistant'])
  });

  const result = { mode: orientation.mode, raw: orientation };

  if (orientation.mode === 'recall_plan') {
    result.recall_ids = orientation.recall_ids || [];
    result.reason = orientation.reason || '';
    return result;
  }

  if (orientation.mode === 'tool') {
    result.tool_call = orientation.tool_call;
    return result;
  }

  if (orientation.mode === 'assistant') {
    result.assistant_message = orientation.assistant_message;
    result.next_working_self = orientation.next_working_self || null;
    result.ops = orientation.ops || [];
    return result;
  }

  throw new Error(`Unknown orientation mode: ${orientation.mode}`);
}

export async function runResponsePass({ state, incoming, incoming_id, recalled_deep_memory = [], tool_context = [] }) {
  const apiKey = getEnv('OPENAI_API_KEY');
  const model = getEnv('OPENAI_MODEL');

  if (!apiKey) throw new Error('OPENAI_API_KEY is not set.');
  if (!model) throw new Error('OPENAI_MODEL is not set.');

  const s = state.state;
  const responseContext = {
    incoming_id,
    incoming,
    working_self: s.working_self,
    recent_conversation: s.recent_conversation,
    memory_index: s.memory_index,
    recent_tool_runs: s.recent_tool_runs,
    recalled_deep_memory,
    tool_context
  };

  const responseUser = JSON.stringify(responseContext);
  const output = await requestModelJson({
    apiKey,
    model,
    userContent: responseUser,
    stage: 'RESPONSE',
    allowedModes: new Set(['assistant', 'tool', 'recall_plan'])
  });

  if (output.mode === 'tool') return { mode: 'tool', tool_call: output.tool_call };
  if (output.mode === 'assistant') return { mode: 'assistant', assistant_message: output.assistant_message, next_working_self: output.next_working_self || null, ops: output.ops || [] };
  if (output.mode === 'recall_plan') return { mode: 'recall_plan', recall_ids: output.recall_ids || [], reason: output.reason || '' };

  throw new Error(`Unknown response mode: ${output.mode}`);
}

async function callAPI(apiKey, payload) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const text = await response.text();
    logEvent(`API_ERROR status=${response.status} body=${text.slice(0, 200)}`);
    throw new Error(`OpenAI request failed: ${response.status} ${text}`);
  }

  return response.json();
}
