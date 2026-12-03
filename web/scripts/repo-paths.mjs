// One place for every path the website uses outside its own folder.
//
// Repository layout (relative to the repository root):
//   web/                  this website
//   platform/task-tests/  Python task-test harness (package shijinshi_ethics)
//   examples/             sample agents and sample materials
//   docs/methods/         review methods, basis ledger and risk matrix
//   .work/                local run data, never committed
//
// Environment overrides:
//   SHIJINSHI_WORK_DIR        local run data (default <repo>/.work)
//   SHIJINSHI_RUNTIME_DIR     Python runtime made by platform/setup_runtime.sh (default <work>/runtime)
//   SHIJINSHI_TASK_TESTS_DIR  task-test harness (default <repo>/platform/task-tests)
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = resolve(SITE_DIR, '..');
export const EXAMPLES_DIR = resolve(REPO_ROOT, 'examples');
export const METHODS_DIR = resolve(REPO_ROOT, 'docs/methods');

export function taskTestsDir(env = process.env) {
  return env.SHIJINSHI_TASK_TESTS_DIR || resolve(REPO_ROOT, 'platform/task-tests');
}

export function workDir(env = process.env) {
  return env.SHIJINSHI_WORK_DIR || resolve(REPO_ROOT, '.work');
}

export function runtimeDir(env = process.env) {
  return env.SHIJINSHI_RUNTIME_DIR || resolve(workDir(env), 'runtime');
}

// Sub-folders of the work directory, one per kind of local record.
export const WORK_FOLDERS = Object.freeze({
  nativeBatches: 'native-batches',          // multi-model attack batches, budgets, model receipts
  nativeRuns: 'native-runs',                // runs against a customer's own agent API
  nativeAttackPlans: 'native-attack-plans', // generated attack plans and their reviews
  arenaCampaigns: 'arena-campaigns',        // sandbox arena campaigns
  reviewDiagnostics: 'review-diagnostics',  // model outputs rejected by validation
  exports: 'exports',                       // reports exported by command-line scripts
});

export function workPath(folder, env = process.env) {
  return resolve(workDir(env), WORK_FOLDERS[folder] || folder);
}

export function examplePath(...parts) {
  return resolve(EXAMPLES_DIR, ...parts);
}
