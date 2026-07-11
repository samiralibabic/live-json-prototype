# Live JSON Conversation Prototype

A runnable prototype for a persistent conversational system with one local canonical JSON state. OpenAI receives bounded foreground context, selectively recalls deep memory, and proposes validated state updates.

## Architecture

Each user turn follows an orientation-first flow:

1. The harness appends the user message to `recent_conversation`.
2. The orientation pass receives the incoming message, `working_self`, recent conversation, memory index, recent tool runs, and tool context. It does not receive `deep_memory`.
3. Orientation can return an assistant response directly, request a selective `recall_plan`, or call a code tool. Tool results are recorded and the pass continues.
4. When orientation requests recall, only the selected deep-memory entries are supplied to the response pass. The response pass can recall more memory, call tools, or return the final assistant response.
5. The harness validates the response and operations, applies the operations, merges `next_working_self`, appends the assistant message, enforces foreground bounds, snapshots the prior state, and atomically saves the new state.

This is not always two OpenAI requests: an orientation pass can produce an assistant response without a separate response pass.

## Included Files

- `server.js` - Node HTTP server, API, static UI, and `.env` loading.
- `src/engine.js` - turn orchestration, recall flow, tool loop, and state commits.
- `src/openaiModel.js` - OpenAI structured-output adapter.
- `src/state.js` - state initialization, validation, snapshots, and atomic persistence.
- `src/applyOps.js` - state operation application and foreground bounds.
- `src/validate.js` - model output, tool-call, and operation validation.
- `kernel/` - restricted code-tool execution, code snapshots, and rollback.
- `public/` - browser chat and live-state inspector.
- `data/conversations/default.example.json` - sanitized initial-state example.

## Requirements

- Node.js 20 or newer
- An OpenAI API key
- An OpenAI model that supports strict JSON-schema structured outputs

## Setup

Install dependencies and configure OpenAI:

```bash
npm install
```

Create a local `.env` file:

```bash
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=your_structured_output_model_here
```

Start the server:

```bash
npm start
```

Then open `http://localhost:3000`.

OpenAI is the only runtime model adapter in this revision. There is no mock mode or `LIVE_JSON_PROVIDER` switch.

## State Persistence

The default canonical state is `data/conversations/default.json`. It is created automatically with an empty schema-valid state when it does not exist. It is intentionally ignored by Git because it can contain conversation and user-model data; use `default.example.json` as a safe reference.

To run against an isolated state file, export `LIVE_JSON_STATE_FILE` before starting Node:

```bash
LIVE_JSON_STATE_FILE=../data/conversations/local.json npm start
```

`LIVE_JSON_STATE_FILE` is read while modules initialize, so set it in the shell rather than relying on `.env`.

Before a model-driven save, the current state file is copied to `data/snapshots/state/<timestamp>/`. Those snapshots are local history only; there is no state-snapshot restoration API. Code-patch rollback is separate: a successful patch saves `data/snapshots/last-good.json`, which powers `rollback_last_good`.

## OpenAI Reliability Checks

The adapter uses Chat Completions with strict JSON-schema output and a temperature of `0.4`. It logs request metadata and response previews, retries malformed or protocol-invalid responses once, and rejects assistant messages that look like embedded protocol JSON.

## HTTP API

### `GET /api/state`

Returns the current loaded canonical state.

### `POST /api/chat`

Request body:

```json
{ "message": "hello" }
```

Returns the assistant message, validated model output, tool context, and updated state.

### `POST /api/reset`

Replaces the canonical state with a clean initial state.

### `GET /api/export`

Returns the current loaded state serialized as JSON.

## State Operations

The model can propose these validated operations:

- `update_working_self`
- `create_memory_index_entry`
- `archive_to_deep_memory`
- `reorder_memory_index`
- `drop_memory_index_entry`
- `update_deep_memory_entry`
- `drop_deep_memory_entry`

Archival is model-directed. When foreground limits are exceeded, the harness retains the newest 60 conversation items, the newest 8 recent tool runs, and at most 200 memory-index entries.

## Restricted Code Tools

The conversation loop can request these internal tools:

- `read_file(path)`
- `search_code(query)`
- `apply_patch(path, diff)`
- `run_smoke_test()`
- `rollback_last_good()`
- `list_files(path)`

Patches are limited to the allowlisted files in `kernel/guard.js`. Each patch is snapshotted, smoke-tested, and restored automatically if the patch or test fails. Tool runs are kept in `recent_tool_runs`; older runs are moved to `archived_tool_runs`.

## Test

The smoke test resets its selected state file, so run it against a disposable path:

```bash
LIVE_JSON_STATE_FILE=../data/conversations/smoke-test.json npm run test:smoke
```

## Limitations

- This is a prototype, not a hardened production memory system.
- There is no authentication, multi-user support, database, or background processing.
- The server exposes conversation state through its local API; do not deploy it publicly without access controls.
- The smoke test covers state, operations, and output validation, but not live OpenAI calls, recall orchestration, or snapshot restoration.
- State snapshots have no retention policy, inspection UI, or restoration workflow.
