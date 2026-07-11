# Live JSON Conversation Prototype

A runnable prototype for the design you described:

- one canonical JSON state
- model sees the whole current state every turn
- model returns a natural reply plus state operations
- harness validates and applies those operations
- compaction can archive or summarize older turns without breaking continuity

## What is included

- `server.js` — tiny Node server with API + static UI
- `src/engine.js` — turn loop
- `src/openaiModel.js` — optional OpenAI structured-output adapter
- `src/mockModel.js` — local no-key mock mode for immediate testing
- `src/applyOps.js` — patch application engine
- `src/validate.js` — output + op validation
- `kernel/guard.js` — protected editable-path allowlist
- `kernel/snapshot.js` — last-good snapshot storage + rollback
- `kernel/patch.js` — tool execution + patch/smoke/rollback flow
- `public/` — browser UI for chatting and inspecting the live JSON
- `data/conversations/default.json` — persisted canonical state

## Quick start

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

By default the app runs in `mock` mode, so you can test the full loop without any API key.

## OpenAI mode

Set environment variables before starting:

```bash
export LIVE_JSON_PROVIDER=openai
export OPENAI_API_KEY=your_key_here
export OPENAI_MODEL=your_structured_output_model_here
npm start
```

Notes:

- Leave `LIVE_JSON_PROVIDER` unset or set it to `mock` for local testing.
- The OpenAI adapter expects a model that supports JSON-schema structured outputs.
- The harness still validates model output before it becomes canonical state.
- Optional: set `LIVE_JSON_STATE_FILE` to use a different JSON file (useful for isolated test runs).

## HTTP API

### `GET /api/state`
Return the current canonical JSON state.

### `POST /api/chat`
Body:

```json
{ "message": "hello" }
```

Returns:

- assistant message
- structured model output
- updated canonical state

### `POST /api/reset`
Reset to a clean initial state.

### `GET /api/export`
Return the raw saved JSON.

## Implemented operations

- `update_props`
- `set_working_state`
- `archive_items`
- `compress_span`
- `merge_items`
- `drop_items` (implemented but guarded; not used by default)

## Safe self-patching (v1)

The same conversation loop can now call a small internal code-tool set.
Tool calls are tracked as first-class state transitions in `state.tool_runs`.

Available tools:

- `read_file(path)`
- `search_code(query)`
- `apply_patch(path, diff)`
- `run_smoke_test()`
- `rollback_last_good()`
- `list_files(path)`

Patch flow:

1. model reads/searches files
2. model proposes unified diff for one file
3. kernel checks allowlist
4. snapshot is created for target file
5. patch is applied
6. smoke test runs
7. on failure, rollback is automatic

Conversation loop with tools:

1. user message is appended to `state.conversation`
2. model returns either assistant output or one `tool_call`
3. on `tool_call`, harness executes the tool and appends a `tool_run` record
4. harness updates `working_state.last_tool_run_id` and re-calls the model
5. loop continues until model returns a normal assistant reply with `next_state`

State commit path:

- The model owns `file.state` (not raw JSON text patching).
- On final assistant output, the harness parses and validates `next_state` (JSON string for full `state` replacement), snapshots current file, and atomically writes the replacement state.
- Hard guards are enforced during save: unique ids, newest user turn retention, current-turn tool-run retention, and size limits.

Editable file allowlist (v1):

- `src/constants.js`
- `src/validate.js`
- `src/applyOps.js`
- `src/openaiModel.js`
- `public/app.js`
- `public/styles.css`

Everything in `kernel/` is protected and not patchable.

## Design choices

### Why patch-out instead of full-state-out?
Because it is safer.

You wanted one live JSON that the model owns. This prototype keeps that exact idea, but the model edits it through operations. That gives you:

- easier validation
- easier rollback
- less whole-state drift
- a cleaner audit trail

### Why keep mock mode?
So you can test the full harness, UI, state evolution, and compaction behavior immediately without depending on provider credentials.

## Limitations of this prototype

- It is a prototype, not a hardened production memory system.
- There is no auth, multi-user support, database, or background processing.
- The mock model is deliberately simple.
- The OpenAI adapter is optional and not tested inside this environment because no user API key is available here.
- There is no token-count-based compaction yet; compaction is heuristic.
- The canonical state can still grow too large if you disable or weaken compaction.

## Good next steps

1. add token-budget measurement
2. add revision history / rollback snapshots
3. separate observed facts from inferred meaning more explicitly
4. add a memory-op audit log in the UI
5. add provider adapters beyond OpenAI
6. move persistence from JSON file to SQLite or Postgres
