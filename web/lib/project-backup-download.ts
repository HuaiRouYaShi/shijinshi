export async function prepareProjectBackup(value: unknown, filename: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch("/api/local-governance/backup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value, filename }), signal });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "暂时无法生成项目备份，请重试。");
  if (typeof data?.url !== "string" || !/^\/api\/local-governance\/backup\/[a-f0-9]{64}$/.test(data.url)) throw new Error("备份文件入口无效，请重新生成。");
  return data.url;
}
