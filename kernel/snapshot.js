import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveWorkspacePath } from './guard.js';

const SNAPSHOT_DIR = resolveWorkspacePath('data/snapshots').absolute;
const LAST_GOOD_FILE = path.join(SNAPSHOT_DIR, 'last-good.json');

async function ensureSnapshotDir() {
  await fs.mkdir(SNAPSHOT_DIR, { recursive: true });
}

export async function createSnapshot(paths = [], note = 'patch_attempt') {
  await ensureSnapshotDir();
  const files = [];

  for (const inputPath of paths) {
    const resolved = resolveWorkspacePath(inputPath);
    const content = await fs.readFile(resolved.absolute, 'utf8');
    files.push({ path: resolved.relative, content });
  }

  return {
    created_at: new Date().toISOString(),
    note,
    files
  };
}

export async function saveLastGood(snapshot) {
  await ensureSnapshotDir();
  await fs.writeFile(LAST_GOOD_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
}

export async function loadLastGood() {
  try {
    const raw = await fs.readFile(LAST_GOOD_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function restoreSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.files) || snapshot.files.length === 0) {
    throw new Error('No snapshot data available to restore.');
  }
  for (const file of snapshot.files) {
    const resolved = resolveWorkspacePath(file.path);
    await fs.writeFile(resolved.absolute, String(file.content ?? ''), 'utf8');
  }
}

export async function rollbackLastGood() {
  const snapshot = await loadLastGood();
  if (!snapshot) {
    return {
      ok: false,
      restored_files: [],
      message: 'No last-good snapshot found.'
    };
  }
  await restoreSnapshot(snapshot);
  return {
    ok: true,
    restored_files: snapshot.files.map((item) => item.path),
    message: 'Rolled back last successful patch.'
  };
}
