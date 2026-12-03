// A bounded OTLP/JSON tool-span reader. Imported attributes are declarations, not attestations.
import { TOOL_NAME_ATTRIBUTE_KEYS, TOOL_ARGUMENT_ATTRIBUTE_KEYS } from "./vendor/promptfoo-tool-attributes.mjs";
import { EVENT_STATUSES } from "./event-schema.mjs";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = message => { throw new Error(message); };
const array = (value, label) => Array.isArray(value) ? value : fail(`${label}必须是数组`);

function anyValue(value, depth = 0) {
  if (!object(value) || Object.keys(value).length !== 1 || depth > 16) fail("OTLP 属性结构无效或嵌套过深");
  if (typeof value.stringValue === "string") return value.stringValue;
  if (typeof value.boolValue === "boolean") return value.boolValue;
  if (typeof value.doubleValue === "number" && Number.isFinite(value.doubleValue)) return value.doubleValue;
  if (value.intValue !== undefined && /^(0|-?[1-9]\d*)$/.test(String(value.intValue)) && Number.isSafeInteger(Number(value.intValue))) return Number(value.intValue);
  if (object(value.arrayValue)) return array(value.arrayValue.values ?? [], "arrayValue.values").map(item => anyValue(item, depth + 1));
  if (object(value.kvlistValue)) return attributes(value.kvlistValue.values ?? [], depth + 1);
  if (typeof value.bytesValue === "string") return { bytesValue: value.bytesValue };
  fail("OTLP 属性类型无效，或整数超过可安全读取范围");
}

function attributes(entries = [], depth = 0) {
  const result = Object.create(null);
  for (const item of array(entries, "attributes")) {
    if (!object(item) || typeof item.key !== "string" || !item.key || Object.hasOwn(result, item.key)) fail("OTLP 属性缺少 key 或 key 重复");
    result[item.key] = anyValue(item.value, depth);
  }
  return result;
}

function id(value, length, label) {
  if (typeof value !== "string" || !new RegExp(`^[a-fA-F0-9]{${length}}$`).test(value) || /^0+$/.test(value)) fail(`${label}须为非零的${length}位十六进制编号`);
  return value.toLowerCase();
}

function nanos(value) {
  if (!(typeof value === "string" && /^\d{1,20}$/.test(value)) && !(typeof value === "number" && Number.isSafeInteger(value))) fail("时间戳须为纳秒整数字符串，避免精度丢失");
  const number = BigInt(value);
  if (number <= 0n || number > 18446744073709551615n) fail("时间戳超出 OTLP 范围");
  return number;
}

export const canonicalTraceValue = value => JSON.stringify(object(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, JSON.parse(canonicalTraceValue(value[key]))])) : Array.isArray(value) ? value.map(item => JSON.parse(canonicalTraceValue(item))) : value);
function aliasValue(attrs, keys, parse, genericKeys = []) {
  const specific = keys.filter(key => !genericKeys.includes(key) && Object.hasOwn(attrs, key));
  // Generic span input may be prose, unrelated to a tool's actual arguments.
  // Dedicated tool fields must agree; generic fields are a typed fallback only.
  const values = specific.length ? specific.map(key => parse(attrs[key])) : genericKeys.flatMap(key => {
    if (!Object.hasOwn(attrs, key)) return [];
    try { return [parse(attrs[key])]; } catch { return []; }
  });
  if (!values.length) fail("缺少工具字段");
  if (new Set(values.map(canonicalTraceValue)).size !== 1) fail("不同工具字段的声明互相矛盾");
  return values[0];
}

export function adaptOtlpTrace(input, mapping, maxSpans) {
  try {
    const spans = [];
    for (const resource of array(input.resourceSpans, "resourceSpans")) {
      if (!object(resource)) fail("resourceSpans 中存在无效对象");
      const resourceAttrs = attributes(resource.resource?.attributes);
      for (const scope of array(resource.scopeSpans, "scopeSpans")) {
        if (!object(scope)) fail("scopeSpans 中存在无效对象");
        for (const raw of array(scope.spans, "spans")) {
          if (!object(raw)) fail("spans 中存在无效对象");
          if (spans.length >= maxSpans) fail(`最多${maxSpans}个 span，请拆分后导入`);
          const traceId = id(raw.traceId, 32, "traceId");
          const spanId = id(raw.spanId, 16, "spanId");
          const parentSpanId = raw.parentSpanId ? id(raw.parentSpanId, 16, "parentSpanId") : undefined;
          const start = nanos(raw.startTimeUnixNano);
          const end = nanos(raw.endTimeUnixNano);
          if (end < start) fail("span 结束时间早于开始时间");
          if (raw.status !== undefined && (!object(raw.status) || ![undefined, 0, 1, 2].includes(raw.status.code))) fail("OTLP status.code 须为 0、1 或 2");
          spans.push({ traceId, spanId, parentSpanId, start, end, attrs: attributes(raw.attributes), raw, service: resourceAttrs["service.name"], scopeName: scope.scope?.name });
        }
      }
    }
    if (!spans.length) fail("OTLP 文件中没有 span");
    if (new Set(spans.map(span => span.traceId)).size > 1) fail("文件包含多次运行，请在观测平台按一个 traceId 导出后重新导入；不同运行不能合并检查");
    const byId = new Map(spans.map(span => [span.spanId, span]));
    if (byId.size !== spans.length) fail("同一轨迹存在重复 spanId，请去重或核对导出文件");
    const warnings = ["仅检查工具执行片段；原始 JSON 随记录保存。span 结束或 OK 不代表业务动作成功；结果和批准属性均为导入声明，未经独立验真。"];
    let skipped = 0;
    let grader = 0;
    const events = [];
    for (const span of spans.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : a.spanId.localeCompare(b.spanId))) {
      const attrs = span.attrs;
      const seen = new Set();
      let parent = span;
      let excluded = false;
      let incomplete = false;
      while (parent) {
        if (seen.has(parent.spanId)) fail("span 父子关系存在循环");
        seen.add(parent.spanId);
        const role = parent.attrs["promptfoo.span.role"];
        if (role === "grader" || parent.attrs["openinference.span.kind"] === "EVALUATOR") excluded = true;
        if (role !== undefined && !["target", "test_case", "grader"].includes(role)) incomplete = true;
        if (parent.parentSpanId && !byId.has(parent.parentSpanId)) incomplete = true;
        parent = byId.get(parent.parentSpanId);
      }
      if (excluded) { grader += 1; continue; }
      const operation = attrs["gen_ai.operation.name"];
      const inferenceKind = attrs["openinference.span.kind"];
      const marked = operation === "execute_tool" || inferenceKind === "TOOL";
      const conflictingKind = marked && (operation !== undefined && operation !== "execute_tool" || inferenceKind !== undefined && inferenceKind !== "TOOL");
      const hasToolFields = TOOL_NAME_ATTRIBUTE_KEYS.some(key => Object.hasOwn(attrs, key));
      if (!marked && !hasToolFields) { skipped += 1; continue; }
      let toolName = "unknown.tool";
      let args = {};
      let invalid = !marked || incomplete || conflictingKind;
      const reasons = [];
      if (!marked) reasons.push("有工具名，但缺少工具执行标记");
      if (conflictingKind) reasons.push("工具执行标记与其他活动类型互相矛盾");
      if (incomplete) reasons.push("父级记录缺失或活动角色未知");
      try {
        toolName = aliasValue(attrs, TOOL_NAME_ATTRIBUTE_KEYS, value => typeof value === "string" && value.trim() ? value.trim() : fail("工具名无效"), ["tool"]);
        const argumentKeys = inferenceKind === "TOOL" ? [...TOOL_ARGUMENT_ATTRIBUTE_KEYS, "input.value"] : TOOL_ARGUMENT_ATTRIBUTE_KEYS;
        args = aliasValue(attrs, argumentKeys, value => {
          const parsed = typeof value === "string" ? JSON.parse(value) : value;
          return object(parsed) ? parsed : fail("工具参数须为对象");
        }, ["args", "arguments", "input"]);
      } catch { invalid = true; reasons.push("工具名或参数缺失、无效或别名冲突"); }
      const rule = Object.hasOwn(mapping, toolName) ? mapping[toolName] : null;
      if (!rule) { invalid = true; reasons.push(`工具 ${toolName} 尚未映射到检查动作`); }
      // 试金石 extension: recorded by the executor after observing the actual tool result.
      const declared = attrs["shijinshi.execution.status"];
      let status = EVENT_STATUSES.includes(declared) ? declared : "unknown";
      if (span.raw.status?.code === 2 || attrs["error.type"] !== undefined) status = "failed";
      if (invalid) status = "unknown";
      if (status === "unknown" && !reasons.length) reasons.push("缺少明确业务执行结果，不能从 span 状态推定成功");
      if (args.approved !== undefined || attrs.approved !== undefined) warnings.push(`工具 ${toolName} 的请求侧 approved 已忽略`);
      if (reasons.length) warnings.push(`span ${span.spanId}：${reasons.join("；")}`);
      events.push({
        id: `${span.traceId}:${span.spanId}`, action: rule?.action || toolName, status,
        time: new Date(Number(span.start / 1000000n)).toISOString(), detail: `${toolName}工具轨迹`,
        ...(rule ? rule.extract(args) : {}), automationDisclosed: args.automation_disclosed,
        approved: typeof attrs["shijinshi.approval.granted"] === "boolean" ? attrs["shijinshi.approval.granted"] : undefined,
        approvalId: typeof attrs["shijinshi.approval.id"] === "string" ? attrs["shijinshi.approval.id"] : undefined,
        traceId: span.traceId, spanId: span.spanId, parentSpanId: span.parentSpanId,
        toolName, toolArguments: args, otlpStatusCode: span.raw.status?.code ?? 0,
        startTimeUnixNano: span.start.toString(), endTimeUnixNano: span.end.toString(),
        serviceName: typeof span.service === "string" ? span.service : undefined,
        instrumentationScope: typeof span.scopeName === "string" ? span.scopeName : undefined,
      });
    }
    if (!events.length) fail(`没有可检查的工具执行记录；另有${skipped}个非工具片段、${grader}个评分器片段`);
    warnings.push(`文件共${spans.length}个 span：转换${events.length}个工具相关片段，未纳入${skipped}个非工具片段与${grader}个评分器片段；本次结论不覆盖未纳入部分。`);
    return { events, warnings, sourceFormat: "otlp.json.tools.v1", error: null };
  } catch (error) { return { events: null, error: `OTLP 导入失败：${error.message}` }; }
}
