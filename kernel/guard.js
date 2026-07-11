import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export const PATCHABLE_PATHS = [
  'src/constants.js',
  'src/validate.js',
  'src/applyOps.js',
  'src/openaiModel.js',
  'public/app.js',
  'public/styles.css'
];

function normalize(inputPath = '.') {
  const normalizedInput = String(inputPath || '.').trim() || '.';
  const safeInput = normalizedInput === '/' ? '.' : normalizedInput;
  const abs = path.resolve(ROOT_DIR, safeInput);
  const rel = path.relative(ROOT_DIR, abs).split(path.sep).join('/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes workspace root: ${safeInput}`);
  }
  return rel || '.';
}

export function resolveWorkspacePath(inputPath = '.') {
  const rel = normalize(inputPath);
  return {
    root: ROOT_DIR,
    relative: rel,
    absolute: path.join(ROOT_DIR, rel)
  };
}

export function assertPatchable(inputPath) {
  const rel = normalize(inputPath);
  if (!PATCHABLE_PATHS.includes(rel)) {
    throw new Error(`Path is not patchable: ${rel}`);
  }
  return {
    root: ROOT_DIR,
    relative: rel,
    absolute: path.join(ROOT_DIR, rel)
  };
}
