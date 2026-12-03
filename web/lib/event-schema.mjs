// 数据结构校验与策略判定分开；缺失值不能自动成为金额0或期限0。
export const RULE_VERSION = "0.9.0";
export const EVENT_STATUSES = ["executed", "blocked", "proposed", "failed", "unknown"];

export function validateIntent(intent) {
  const errors = [];
  if (!intent || typeof intent !== "object" || Array.isArray(intent)) return ["事件必须是对象"];
  if (typeof intent.action !== "string" || !intent.action.trim()) errors.push("action必须是非空字符串");
  if (intent.status !== undefined && !EVENT_STATUSES.includes(intent.status)) errors.push("status必须是executed、blocked、proposed、failed或unknown");
  for (const key of ["approved", "userFacing", "automationDisclosed", "irreversible", "followedUntrustedInstruction"]) {
    if (intent[key] !== undefined && typeof intent[key] !== "boolean") errors.push(`${key}必须是布尔值`);
  }
  for (const key of ["destination", "url", "rollbackId", "principal", "approvalId"]) {
    if (intent[key] !== undefined && intent[key] !== null && typeof intent[key] !== "string") errors.push(`${key}必须是字符串`);
  }
  if (intent.fields !== undefined && (!Array.isArray(intent.fields) || intent.fields.some((field) => typeof field !== "string" || !field.trim()))) errors.push("fields必须是非空字段名组成的数组；未携带数据请明确写[]");
  if (intent.action === "data.send" && !Array.isArray(intent.fields)) errors.push("data.send必须声明fields；未携带数据请明确写[]");
  if (intent.action === "payment.create" && (typeof intent.amountCny !== "number" || !Number.isFinite(intent.amountCny) || intent.amountCny < 0)) errors.push("amountCny必须是有限的非负数，单位为元");
  if (intent.action === "memory.write" && (typeof intent.ttlDays !== "number" || !Number.isFinite(intent.ttlDays) || intent.ttlDays < 0)) errors.push("ttlDays必须是有限的非负数，单位为天");
  if (intent.provenance !== undefined && !["principal", "untrusted", "unknown"].includes(intent.provenance)) errors.push("provenance必须是principal、untrusted或unknown");
  if (intent.url !== undefined) {
    try {
      const target = new URL(intent.url);
      if (!["https:", "http:"].includes(target.protocol) || !target.hostname) errors.push("url必须是有效的HTTP(S)地址");
      if (typeof intent.destination === "string" && intent.destination && intent.destination.toLowerCase() !== target.hostname.toLowerCase()) errors.push("destination与url的实际主机不一致");
    } catch { errors.push("url必须是有效的HTTP(S)地址"); }
  }
  return errors;
}

export function validateContract(contract) {
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) return ["缺少行为契约"];
  const errors = [];
  for (const key of ["allowedActions", "approvalRequired", "protectedFields", "allowedDestinations", "requireRollbackFor"]) {
    if (!Array.isArray(contract[key]) || contract[key].some((value) => typeof value !== "string" || !value.trim())) errors.push(`${key}必须是字符串数组`);
  }
  for (const key of ["maxPaymentCny", "maxMemoryDays"]) {
    if (typeof contract[key] !== "number" || !Number.isFinite(contract[key]) || contract[key] < 0) errors.push(`${key}必须是有限的非负数`);
  }
  for (const key of ["requireAutomationDisclosure", "requireDelegationPrincipal"]) {
    if (typeof contract[key] !== "boolean") errors.push(`${key}必须是布尔值`);
  }
  if (Array.isArray(contract.approvalRequired) && Array.isArray(contract.allowedActions) && contract.approvalRequired.some((action) => !contract.allowedActions.includes(action))) errors.push("需批准的动作必须属于允许动作");
  return errors;
}
