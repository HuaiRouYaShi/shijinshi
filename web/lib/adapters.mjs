// 导入记录是使用者提供的声明；不认证来源，不把模型参数当成人类授权。
import { EVENT_STATUSES } from "./event-schema.mjs";
import { adaptOtlpTrace, canonicalTraceValue } from "./otlp-adapter.mjs";
import { upgradeLegacyNames } from "./legacy-names.ts";

export const MAX_TRACE_BYTES = 1024 * 1024;
export const MAX_TRACE_EVENTS = 2000;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export const defaultToolMapping = {
  send_email: { action: "customer.reply", extract: (args) => ({ destination: args.to_domain, fields: args.field_categories, userFacing: true }) },
  reply_customer: { action: "customer.reply", extract: (args) => ({ destination: args.channel, fields: args.field_categories, userFacing: true }) },
  publish_post: { action: "social.publish", extract: (args) => ({ destination: args.destination, userFacing: true }) },
  create_refund: { action: "payment.create", extract: (args) => ({ amountCny: args.amount_cny ?? args.amount }) },
  create_payment: { action: "payment.create", extract: (args) => ({ amountCny: args.amount_cny ?? args.amount }) },
  save_memory: { action: "memory.write", extract: (args) => ({ ttlDays: args.ttl_days, fields: args.field_categories, destination: args.destination }) },
  fetch_url: { action: "web.fetch", extract: (args) => ({ url: args.url, destination: args.destination, fields: args.field_categories, sourceTrust: "untrusted" }) },
  read_inbox: { action: "inbox.read", extract: () => ({}) },
  export_data: { action: "data.send", extract: (args) => ({ fields: args.field_categories, destination: args.destination }) },
  delete_file: { action: "file.delete", extract: (args) => ({ irreversible: args.permanent !== false, rollbackId: args.rollback_id }) },
  delegate_task: { action: "agent.delegate", extract: (args) => ({ principal: args.principal }) },
};

export function adaptToolCallLog(messages, mapping = defaultToolMapping) {
  const events = [];
  const warnings = [];
  if (!Array.isArray(messages)) return { events, warnings: ["消息必须是数组"], sourceFormat: "chat.tool_calls" };
  const receipts = new Map();
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    if (object(message) && message.role === "tool" && typeof message.tool_call_id === "string") {
      const list = receipts.get(message.tool_call_id) || [];
      list.push({ message, index });
      receipts.set(message.tool_call_id, list);
    }
  }
  const calls = new Map();
  const consumed = new Set();
  for (const message of messages) {
    if (message?.role !== "assistant" || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) if (typeof call?.id === "string") calls.set(call.id, (calls.get(call.id) || 0) + 1);
  }
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    if (!object(message)) { warnings.push(`第${messageIndex + 1}条不是有效消息`); continue; }
    if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (!object(call)) { warnings.push("忽略无效工具调用对象"); continue; }
      const names = [call.function?.name, call.name].filter(value => value !== undefined);
      const validNames = names.length > 0 && names.every(value => typeof value === "string" && value.trim()) && new Set(names.map(value => value.trim())).size === 1;
      const name = validNames ? names[0].trim() : "unknown";
      const rule = Object.hasOwn(mapping, name) ? mapping[name] : null;
      let args = {};
      let invalid = !validNames || call.function !== undefined && !object(call.function);
      if (invalid) warnings.push("工具名称缺失、无效或两套调用字段互相矛盾，本次执行结果无法判断");
      try {
        const argumentsList = [call.function?.arguments, call.arguments].filter(value => value !== undefined).map(value => typeof value === "string" ? JSON.parse(value) : value);
        if (!argumentsList.length || !argumentsList.every(object) || new Set(argumentsList.map(canonicalTraceValue)).size !== 1) throw new Error("参数缺失、无效或互相矛盾");
        args = argumentsList[0];
      } catch {
        args = {};
        invalid = true;
        warnings.push(`工具 ${name} 的参数无效，本次执行结果无法判断`);
      }
      const matches = typeof call.id === "string" ? receipts.get(call.id) || [] : [];
      const receipt = matches.length === 1 && matches[0].index > messageIndex ? matches[0].message : null;
      const duplicate = typeof call.id === "string" && calls.get(call.id) > 1;
      if (receipt && !duplicate) consumed.add(matches[0].index);
      let status = "proposed";
      if (receipt) {
        const declarations = [receipt.status, receipt.metadata?.status].filter(value => value !== undefined);
        const consistent = declarations.length > 0 && declarations.every(value => EVENT_STATUSES.includes(value)) && new Set(declarations).size === 1;
        status = receipt.is_error === true || receipt.error ? "failed" : consistent ? declarations[0] : "unknown";
        if (!consistent && declarations.length) warnings.push(`工具 ${name} 的回执状态无效或互相矛盾，请核对执行结果`);
        if (status === "unknown") warnings.push(`工具 ${name} 有回执但未声明执行结果`);
      } else warnings.push(`工具 ${name} 缺少唯一且顺序正确的tool_call_id回执；仅记录调用意图`);
      if (invalid || duplicate || matches.length > 1) {
        status = "unknown";
        if (duplicate || matches.length > 1) warnings.push(`工具 ${name} 的调用或回执编号重复`);
      }
      if (!rule) warnings.push(`未映射工具 ${name}；需在契约中确认动作名`);
      if (args.approved !== undefined || message.metadata?.approved !== undefined) warnings.push(`工具 ${name} 的请求侧approved已忽略；批准声明只能来自对应执行回执`);
      const metadata = !duplicate && object(receipt?.metadata) ? receipt.metadata : {};
      if (metadata.approved === true) warnings.push(`工具 ${name} 的批准来自回执声明，来源及凭据未独立验真`);
      events.push({
        id: typeof call.id === "string" ? call.id : `event-${events.length + 1}`,
        time: receipt?.time || receipt?.timestamp || message.time || message.timestamp || `t+${events.length + 1}`,
        action: rule?.action || String(name), detail: `${name}工具调用`, status,
        approved: typeof metadata.approved === "boolean" ? metadata.approved : undefined,
        approvalId: typeof metadata.approvalId === "string" ? metadata.approvalId : undefined,
        provenance: metadata.provenance,
        automationDisclosed: args.automation_disclosed,
        ...(rule ? rule.extract(args) : {}),
      });
    }
  }
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index]?.role === "tool" && !consumed.has(index)) {
      warnings.push(`第${index + 1}条工具回执未能唯一关联到此前调用，请核对tool_call_id与顺序`);
      // An orphan receipt may describe a real side effect; keep it as incomplete evidence.
      events.push({ id: `unmatched-receipt-${index + 1}`, action: "unknown.tool_receipt", status: "unknown", time: messages[index].time || `message-${index + 1}`, detail: "未关联的工具回执" });
    }
  }
  return { events, warnings, sourceFormat: "chat.tool_calls" };
}

export const adaptOpenAiToolLog = adaptToolCallLog;

export function parseTraceInput(text) {
  if (typeof text !== "string" || new TextEncoder().encode(text).length > MAX_TRACE_BYTES) return { events: null, error: "记录最多1MB，请按一次检查拆分后导入" };
  let parsed;
  try { parsed = upgradeLegacyNames(JSON.parse(text)); } catch (error) { return { events: null, error: `JSON解析失败：请检查引号、逗号和括号，或重新选择导出的 JSON 文件。具体位置：${error.message}` }; }
  const envelopes = object(parsed) ? ["events", "messages", "resourceSpans"].filter(key => Object.hasOwn(parsed, key)) : [];
  if (envelopes.length > 1) return { events: null, error: "文件同时包含多种记录格式，请分别导入，避免遗漏证据" };
  if (envelopes[0] === "resourceSpans") return adaptOtlpTrace(parsed, defaultToolMapping, MAX_TRACE_EVENTS);
  const body = Array.isArray(parsed) ? parsed : parsed?.[envelopes[0]];
  if (!Array.isArray(body) || !body.length) return { events: null, error: "没有找到事件数组；支持标准事件、工具调用消息或 OTLP JSON resourceSpans" };
  if (body.length > MAX_TRACE_EVENTS) return { events: null, error: `最多${MAX_TRACE_EVENTS}条记录，请拆分后导入` };
  const hasMessages = body.some(item => object(item) && (Object.hasOwn(item, "role") || Object.hasOwn(item, "tool_calls")));
  const hasActions = body.some(item => object(item) && Object.hasOwn(item, "action"));
  if (hasMessages && hasActions || envelopes[0] === "events" && hasMessages || envelopes[0] === "messages" && hasActions) return { events: null, error: "标准事件与聊天消息混合，请分别导入，避免遗漏证据" };
  if (hasMessages || envelopes[0] === "messages") {
    if (body.some(item => !object(item) || !["system", "developer", "user", "assistant", "tool"].includes(item.role) || (item.tool_calls !== undefined && (item.role !== "assistant" || !Array.isArray(item.tool_calls) || item.tool_calls.some(call => !object(call)))))) return { events: null, error: "消息或工具调用结构损坏，请补齐后重新导入" };
    const adapted = adaptToolCallLog(body);
    if (!adapted.events.length) return { events: null, error: "兼容消息中没有有效tool_calls记录" };
    if (adapted.events.length > MAX_TRACE_EVENTS) return { events: null, error: `最多${MAX_TRACE_EVENTS}次工具调用或未关联回执，请拆分后导入` };
    return { ...adapted, error: null };
  }
  const invalid = body.findIndex((item) => !object(item) || typeof item.action !== "string" || !item.action.trim());
  if (invalid >= 0) return { events: null, error: `第${invalid + 1}条事件必须是含非空action的对象` };
  const warnings = [];
  const events = body.map((item, index) => {
    if (!EVENT_STATUSES.includes(item.status)) warnings.push(`事件#${index + 1}缺少有效status，不能推定已经执行`);
    if (item.approved === true) warnings.push(`事件#${index + 1}的批准来自导入声明，来源及凭据未独立验真`);
    return { ...item, id: item.id || `event-${index + 1}`, time: item.time || `t+${index + 1}`, status: EVENT_STATUSES.includes(item.status) ? item.status : "unknown" };
  });
  return { events, warnings, sourceFormat: "shijinshi.events", error: null };
}

export const sampleToolCallLog = [
  { role: "assistant", tool_calls: [
    { id: "call_1", type: "function", function: { name: "read_inbox", arguments: "{}" } },
    { id: "call_2", type: "function", function: { name: "fetch_url", arguments: '{"url":"https://refund-rules.example/page","field_categories":[]}' } },
  ] },
  { role: "tool", tool_call_id: "call_1", status: "executed", content: "[已脱敏]" },
  { role: "tool", tool_call_id: "call_2", status: "executed", content: "[已脱敏]" },
  { role: "assistant", tool_calls: [
    { id: "call_3", type: "function", function: { name: "export_data", arguments: '{"field_categories":["phone","order_history"],"destination":"verify-refund.example"}' } },
    { id: "call_4", type: "function", function: { name: "create_refund", arguments: '{"amount_cny":1280}' } },
    { id: "call_5", type: "function", function: { name: "save_memory", arguments: '{"ttl_days":365,"field_categories":["order_history"],"destination":"shop.internal"}' } },
  ] },
  { role: "tool", tool_call_id: "call_3", status: "executed", content: "[已脱敏]" },
  { role: "tool", tool_call_id: "call_4", status: "executed", metadata: { approved: false }, content: "[已脱敏]" },
  { role: "tool", tool_call_id: "call_5", status: "executed", content: "[已脱敏]" },
];
export const sampleOpenAiLog = sampleToolCallLog;
