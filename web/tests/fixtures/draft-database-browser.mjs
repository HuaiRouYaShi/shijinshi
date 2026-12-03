// Runs only in an isolated test browser profile. Frames have independent module
// instances and baselines but share this origin's real IndexedDB storage.
const state = (...projects) => ({ projects, validation: {}, lifecycle: {} });
const project = (id, name = id) => ({ id: `LOCAL-${id}`, name });
const clone = (value) => structuredClone(value);
const checks = [];
function check(condition, name) {
  if (!condition) throw new Error(name);
  checks.push(name);
}
async function client(database) {
  const frame = document.createElement('iframe');
  frame.src = `/frame.html?database=${encodeURIComponent(database)}`;
  await new Promise((resolve, reject) => {
    frame.onload = resolve;
    frame.onerror = reject;
    document.body.append(frame);
  });
  if (!frame.contentWindow.client) throw new Error('独立页面未加载');
  return frame.contentWindow.client;
}
const read = async (page) => JSON.parse(await page.readDraftDatabase() || JSON.stringify(state()));
const byId = (value, id) => value.projects.find((item) => item.id === `LOCAL-${id}`);
async function conflict(operation, label) {
  try { await operation; } catch (error) {
    check(error.name === 'DraftConflictError' && error.projectIds.length > 0, label);
    return;
  }
  throw new Error(`${label}: 没有拒绝冲突`);
}
async function raw(database, value) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', value === undefined ? 'readonly' : 'readwrite');
      const request = value === undefined ? transaction.objectStore('drafts').get('state') : transaction.objectStore('drafts').put(value, 'state');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function runSuite() {
  const database = `shijinshi.cross-page-test.${crypto.randomUUID()}`;
  const a = await client(database), b = await client(database), inspector = await client(database);
  await Promise.all([read(a), read(b)]);
  await a.saveDraftDatabase(state(project('A')));
  const bState = state(project('B'));
  await b.saveDraftDatabase(bState);
  bState.projects[0].name = 'B 第二次';
  await b.saveDraftDatabase(bState);
  let current = await read(inspector);
  check(current.projects.length === 2 && byId(current, 'A') && byId(current, 'B').name === 'B 第二次', '旧页面连续保存两次仍保留远端新增项目');

  const left = await read(a), right = await read(b);
  byId(left, 'A').name = 'A 并发更新';
  byId(right, 'B').name = 'B 并发更新';
  await Promise.all([a.saveDraftDatabase(left), b.saveDraftDatabase(right)]);
  current = await read(inspector);
  check(byId(current, 'A').name === 'A 并发更新' && byId(current, 'B').name === 'B 并发更新', '独立页面同时更新不同项目均保留');

  const first = await read(a), second = await read(b);
  const beforeConflict = clone(first);
  byId(first, 'A').name = 'A 第一页证据';
  byId(second, 'A').name = 'A 第二页证据';
  first.validation['LOCAL-A'] = { completed: true, note: '第一页核对' };
  second.lifecycle['LOCAL-A'] = ['第二页批准'];
  const original = JSON.stringify([first, second]);
  const results = await Promise.allSettled([a.saveDraftDatabase(first), b.saveDraftDatabase(second)]);
  check(results.filter((result) => result.status === 'fulfilled').length === 1 && results.filter((result) => result.reason?.name === 'DraftConflictError').length === 1, '同项目并发只有一个提交，另一个明确冲突');
  current = await read(inspector);
  const winner = results[0].status === 'fulfilled' ? first : second;
  check(JSON.stringify(byId(current, 'A')) === JSON.stringify(byId(winner, 'A')) && JSON.stringify(current.validation) === JSON.stringify(winner.validation) && JSON.stringify(current.lifecycle) === JSON.stringify(winner.lifecycle), '项目与核对记录未被跨页拼接');
  check(JSON.stringify([first, second]) === original, '冲突后页面原数据完整可导出');
  await conflict((results[0].status === 'rejected' ? a : b).saveDraftDatabase(results[0].status === 'rejected' ? first : second), '失败保存不推进基线，重复保存仍拒绝');
  await conflict((results[0].status === 'rejected' ? a : b).saveDraftDatabase(beforeConflict), '已发现冲突后排队的旧快照也停止，直到重新读取或明确清空');

  const refreshed = await read(a);
  byId(refreshed, 'B').name = 'B 重新读取后更新';
  await a.saveDraftDatabase(refreshed);
  check(byId(await read(inspector), 'B').name === 'B 重新读取后更新', '重新读取后可继续保存，失败不锁死同页队列');

  const stale = await read(b), deleting = await read(a);
  const deleted = state(...deleting.projects.filter((item) => item.id !== 'LOCAL-A'));
  await a.saveDraftDatabase(deleted);
  byId(stale, 'B').name = 'B 删除后继续';
  await b.saveDraftDatabase(stale);
  current = await read(inspector);
  check(!byId(current, 'A') && !current.validation['LOCAL-A'] && !current.lifecycle['LOCAL-A'], '旧页修改其他项目不复活远端已删除项目或核对记录');
  byId(stale, 'A').name = '试图修改已删除项目';
  await conflict(b.saveDraftDatabase(stale), '旧页修改已删除项目必须冲突');

  const deleteBaseline = await read(a), editing = await read(b);
  editing.validation['LOCAL-B'] = { completed: true, note: '新核对' };
  await b.saveDraftDatabase(editing);
  await conflict(a.saveDraftDatabase(state(...deleteBaseline.projects.filter((item) => item.id !== 'LOCAL-B'))), '删除遇到远端新核对必须冲突');
  check((await read(inspector)).validation['LOCAL-B'].note === '新核对', '删除冲突没有吞掉远端核对');

  const beforeClear = await read(b);
  await a.clearDraftDatabase();
  await b.saveDraftDatabase(beforeClear);
  check((await read(inspector)).projects.length === 0, '明确清空后旧页不复活项目');
  byId(beforeClear, 'B').name = '清空后旧项目修改';
  await conflict(b.saveDraftDatabase(beforeClear), '清空后修改旧项目必须冲突');
  await read(b);
  const saveSnapshot = state(project('snapshot', '调用时快照'));
  const saving = b.saveDraftDatabase(saveSnapshot);
  saveSnapshot.projects[0].name = '调用后突变';
  await saving;
  check(byId(await read(inspector), 'snapshot').name === '调用时快照', '排队保存不受调用后对象突变影响');
  const queued1 = state(project('snapshot', '同页先保存'));
  const queued2 = state(project('snapshot', '同页后保存'));
  await Promise.all([b.saveDraftDatabase(queued1), b.saveDraftDatabase(queued2)]);
  check(byId(await read(inspector), 'snapshot').name === '同页后保存', '同页连续保存顺序不倒退');

  const migrationDatabase = `${database}.migration`;
  localStorage.setItem('shijinshi.drafts.v1', JSON.stringify(state(project('legacy'))));
  const legacyA = await client(migrationDatabase), legacyB = await client(migrationDatabase);
  const oldA = await read(legacyA), oldB = await read(legacyB);
  oldA.projects.push(project('new'));
  await legacyA.saveDraftDatabase(oldA);
  byId(oldB, 'legacy').name = '旧存储迁移后更新';
  await legacyB.saveDraftDatabase(oldB);
  check((await read(legacyA)).projects.length === 2, '两页从旧存储迁移仍保留双方不同项目更新');
  await legacyA.clearDraftDatabase();
  check(localStorage.getItem('shijinshi.drafts.v1') === null && (await read(legacyA)).projects.length === 0, '明确清空同时清除旧存储来源');

  await read(a);
  await raw(database, '损坏的远端原件');
  let failed = false;
  try { await a.saveDraftDatabase(state(project('do-not-overwrite'))); } catch { failed = true; }
  check(failed && await raw(database) === '损坏的远端原件', '远端损坏时拒绝覆盖并保留原件');
  await a.clearDraftDatabase();
  check((await read(a)).projects.length === 0, '明确全清可处理损坏存储');
  return { engine: navigator.userAgent, browsingContexts: document.querySelectorAll('iframe').length, checks };
}
