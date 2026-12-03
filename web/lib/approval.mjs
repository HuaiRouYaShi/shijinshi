// 由可信工具执行层持有；模型参数中的approved字段不能签发批准。
export function approvalScope(intent) {
  const omitted = new Set(["approvalId", "approved", "status", "time", "control", "humanDecision"]);
  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonical(value[key])]));
    return value;
  };
  return JSON.stringify(canonical(Object.fromEntries(Object.entries(intent).filter(([key]) => !omitted.has(key)))));
}

export function createApprovalLedger({ now = () => Date.now() } = {}) {
  const grants = new Map();
  return {
    // 只能在编排层确认真实用户的明确批准之后调用，不能暴露为模型工具。
    grant(intent, { principal, ttlMs = 300000 }) {
      if (typeof principal !== "string" || !principal.trim() || !Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("批准需有效责任主体和有效期");
      const id = crypto.randomUUID();
      grants.set(id, { scope: approvalScope(intent), principal, expiresAt: now() + ttlMs, used: false });
      return id;
    },
    verify(intent) {
      const grant = grants.get(intent.approvalId);
      if (!grant || grant.used || now() >= grant.expiresAt || grant.scope !== approvalScope(intent)) return false;
      grant.used = true;
      return true;
    },
    revoke(id) { grants.delete(id); },
  };
}
