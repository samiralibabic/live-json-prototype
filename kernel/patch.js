import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { assertPatchable, resolveWorkspacePath } from './guard.js';
import { createSnapshot, rollbackLastGood, saveLastGood, restoreSnapshot } from './snapshot.js';

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });

    if (options.input) {
      child.stdin.write(options.input);
    }
    child.stdin.end();
  });
}

function isTextFile(filePath) {
  return /\.(js|json|css|html|md|txt)$/i.test(filePath);
}

function shouldSkipPath(relPath) {
  return relPath.startsWith('node_modules/')
    || relPath.startsWith('.git/')
    || relPath.startsWith('data/conversations/')
    || relPath.startsWith('data/snapshots/');
}

async function walkFiles(startDir, rootDir = startDir) {
  const entries = await fs.readdir(startDir, { withFileTypes: true });
  const out = [];

  for (const entry of entries) {
    const abs = path.join(startDir, entry.name);
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    if (shouldSkipPath(rel)) continue;
    if (entry.isDirectory()) {
      out.push(...(await walkFiles(abs, rootDir)));
    } else {
      out.push(abs);
    }
  }

  return out;
}

async function listFiles(inputPath) {
  const resolved = resolveWorkspacePath(inputPath);
  const entries = await fs.readdir(resolved.absolute, { withFileTypes: true });
  return entries
    .map((entry) => ({
      path: `${resolved.relative}/${entry.name}`.replace(/^\.\//, ''),
      type: entry.isDirectory() ? 'dir' : 'file'
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

async function readFile(inputPath) {
  const resolved = resolveWorkspacePath(inputPath);
  const content = await fs.readFile(resolved.absolute, 'utf8');
  return {
    path: resolved.relative,
    content
  };
}

function buildMatcher(query) {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    throw new Error('search_code requires a non-empty query.');
  }

  const slashRegex = trimmed.match(/^\/(.*)\/([gimsuy]*)$/);
  if (slashRegex) {
    const [, pattern, flags] = slashRegex;
    const safeFlags = [...new Set(flags.replace(/g/g, '').split(''))].join('');
    const rx = new RegExp(pattern, safeFlags.includes('i') ? safeFlags : `${safeFlags}i`);
    return (line) => rx.test(line);
  }

  const hasRegexHints = /[|.*+?()[\]{}\\]/.test(trimmed);
  if (hasRegexHints) {
    try {
      const rx = new RegExp(trimmed, 'i');
      return (line) => rx.test(line);
    } catch {
      // fall through to literal match
    }
  }

  const lower = trimmed.toLowerCase();
  return (line) => line.toLowerCase().includes(lower);
}

async function searchCode(query, inputPath = '.') {
  const base = resolveWorkspacePath(inputPath || '.').absolute;
  const root = resolveWorkspacePath('.').absolute;
  const files = await walkFiles(base, root);
  const hits = [];
  const matches = buildMatcher(query);

  for (const absPath of files) {
    const rel = path.relative(root, absPath).split(path.sep).join('/');
    if (!isTextFile(rel)) continue;

    if (matches(rel)) {
      hits.push({ path: rel, line: 0, text: '(path match)' });
      if (hits.length >= 50) {
        return hits;
      }
    }

    const content = await fs.readFile(absPath, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      if (matches(lines[i])) {
        hits.push({ path: rel, line: i + 1, text: lines[i].trim() });
      }
      if (hits.length >= 50) {
        return hits;
      }
    }
  }

  return hits;
}

async function runSmokeTest() {
  const root = resolveWorkspacePath('.').root;
  const result = await runProcess('npm', ['run', 'test:smoke'], { cwd: root });
  return {
    ok: result.code === 0,
    code: result.code,
    stdout: result.stdout,
    stderr: result.stderr
  };
}

function normalizeDiff(diff = '', relativePath) {
  if (/^---\s+/m.test(diff) && /^\+\+\+\s+/m.test(diff)) {
    return diff;
  }
  return `--- ${relativePath}\n+++ ${relativePath}\n${diff}`;
}

async function applyPatchWithRollback(inputPath, diff) {
  const resolved = assertPatchable(inputPath);
  const snapshot = await createSnapshot([resolved.relative], 'pre_patch');
  const normalizedDiff = normalizeDiff(diff, resolved.relative);

  if (!normalizedDiff.includes(resolved.relative)) {
    return {
      ok: false,
      patched: false,
      smoke: null,
      rolled_back: false,
      message: 'Diff must target the same file as args.path.'
    };
  }

  try {
    const patchResult = await runProcess('patch', ['-p0', '--forward'], {
      cwd: resolved.root,
      input: normalizedDiff
    });

    if (patchResult.code !== 0) {
      await restoreSnapshot(snapshot);
      return {
        ok: false,
        patched: false,
        smoke: null,
        rolled_back: true,
        message: `Patch failed: ${patchResult.stderr || patchResult.stdout}`
      };
    }

    const smoke = await runSmokeTest();
    if (!smoke.ok) {
      await restoreSnapshot(snapshot);
      return {
        ok: false,
        patched: true,
        smoke,
        rolled_back: true,
        message: 'Smoke test failed; restored previous contents.'
      };
    }

    await saveLastGood(snapshot);
    return {
      ok: true,
      patched: true,
      smoke,
      rolled_back: false,
      message: 'Patch applied and smoke test passed.'
    };
  } catch (error) {
    await restoreSnapshot(snapshot);
    return {
      ok: false,
      patched: false,
      smoke: null,
      rolled_back: true,
      message: `Patch flow error: ${error.message}`
    };
  }
}

export async function runToolCall(toolCall) {
  const args = toolCall.args || {};

  switch (toolCall.name) {
    case 'list_files':
      return { ok: true, data: await listFiles(args.path || '.') };
    case 'read_file':
      return { ok: true, data: await readFile(args.path) };
    case 'search_code':
      return { ok: true, data: await searchCode(args.query, args.path || '.') };
    case 'apply_patch':
      return await applyPatchWithRollback(args.path, args.diff);
    case 'run_smoke_test': {
      const smoke = await runSmokeTest();
      return { ok: smoke.ok, ...smoke };
    }
    case 'rollback_last_good':
      return await rollbackLastGood();
    default:
      return { ok: false, message: `Unknown tool: ${toolCall.name}` };
  }
}
