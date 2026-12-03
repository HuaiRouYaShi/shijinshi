import { resolve } from 'node:path';
import { SITE_DIR, workDir } from './repo-paths.mjs';

// Archived run records can carry absolute paths from the machine that produced
// them. Set SHIJINSHI_ARCHIVED_ROOT to that machine's repository root to read
// such a record here. Only the website folder and the local work folder are
// relocated; manifests and hashes are never rewritten, basenames are never
// matched, and arbitrary directories are never redirected.
const KNOWN_PREFIXES = [['web/', () => SITE_DIR], ['.work/', () => workDir()]];

export function archivedWorkspacePath(path, archivedRoot = process.env.SHIJINSHI_ARCHIVED_ROOT) {
  if (typeof path !== 'string' || !archivedRoot) return path;
  const root = archivedRoot.endsWith('/') ? archivedRoot : `${archivedRoot}/`;
  if (!path.startsWith(root)) return path;
  const suffix = path.slice(root.length);
  const known = KNOWN_PREFIXES.find(([prefix]) => suffix.startsWith(prefix));
  if (suffix.split('/').some(part => part === '..' || part === '.') || !known) {
    throw Error('Unsupported historical workspace path.');
  }
  return resolve(known[1](), suffix.slice(known[0].length));
}
