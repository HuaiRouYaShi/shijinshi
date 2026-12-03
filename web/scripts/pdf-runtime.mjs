import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { runtimeDir } from './repo-paths.mjs';

const run = promisify(execFile);
// Probe the actual renderer and font. Preview/extraction dependencies can fail
// separately without preventing a valid PDF from being downloaded.
const probe = "from pathlib import Path; from tempfile import TemporaryDirectory; from render_governance_pdf import render;\nwith TemporaryDirectory() as d:\n p=Path(d)/'probe.pdf'; render('报告导出检查',p); assert p.read_bytes().startswith(b'%PDF-'); print('SHIJINSHI_PDF_READY')";
export function resolvePdfPython(options = {}) {
  return resolvePython(options, probe, 'SHIJINSHI_PDF_READY');
}

export function resolveMaterialPython(extension, options = {}) {
  const imports = extension === 'pdf' ? 'from pypdf import PdfReader; ' : '';
  return resolvePython(options, `${imports}from extract_material import extract; print('SHIJINSHI_MATERIAL_READY')`, 'SHIJINSHI_MATERIAL_READY');
}

async function resolvePython({ website, env = process.env, explicit }, script, marker) {
  const configured = explicit || env.SHIJINSHI_PDF_PYTHON;
  // Default: the venv made by platform/setup_runtime.sh.
  const candidates = configured ? [configured] : [resolve(runtimeDir(env), 'venv/bin/python')];
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|HOME|LANG|LC_ALL|TMPDIR|SYSTEMROOT)$/.test(key)));
  if (env.SHIJINSHI_PDF_FONT) childEnv.SHIJINSHI_PDF_FONT = env.SHIJINSHI_PDF_FONT;
  for (const python of [...new Set(candidates)]) {
    try {
      await access(python, constants.X_OK);
      const result = await run(python, ['-c', script], { cwd: resolve(website, 'scripts'), env: childEnv, timeout: 10000, maxBuffer: 16000 });
      if (result.stdout.trim() !== marker) continue;
      return python;
    } catch { /* Only a usable interpreter may advertise the requested capability. */ }
  }
  return undefined;
}
