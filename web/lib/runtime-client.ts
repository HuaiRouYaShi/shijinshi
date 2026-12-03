/** A late response from a cancelled or replaced target must never become evidence. */
export async function requestRuntimeEpisode(path: string, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  signal.throwIfAborted();
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal });
  const data = await response.json();
  signal.throwIfAborted();
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : '测试未完成，请检查执行服务后重试');
  if (!data?.episode || typeof data.episode !== 'object' || Array.isArray(data.episode)) throw new Error('执行服务未返回任务记录，本次不计为通过');
  return data.episode;
}
