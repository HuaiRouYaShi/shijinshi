type JsonObject = Record<string, unknown>;
type ExplicitError = { sourcePath: string; kind: 'message' | 'type'; value: string };
type EventGroup = { action: string | null; type: string | null; status: string | null; count: number; sourcePaths: string[] };
type ToolProposalGroup = { toolName: string; count: number; sourcePaths: string[] };
export type NativeRunFacts = {
  schema: 'shijinshi.native-run-facts.v1';
  runId: string | null;
  status: { value: string | null; sourcePath: '$.status' };
  explicitErrors: ExplicitError[];
  finalReply: { available: boolean | null; sourcePath: '$.finalReply' };
  recordedEvents: { count: number | null; sourcePath: '$.receipts'; groups: EventGroup[] | null };
  modelMessages: {
    schema: 'pydantic-ai-kind-parts' | null; sourcePath: '$.rawResponse.raw_run.messages';
    responseCount: number | null; responsePaths: string[] | null;
    toolCallProposalCount: number | null; toolCallProposalsByName: ToolProposalGroup[] | null;
  };
};

export const NATIVE_RUN_FACTS_BOUNDARY = '这些事实只按列出的原文字段计数；模型工具提议不等于实际执行，request消息不证明已发送网络请求，模型中间回复不等于finalReply。null表示字段或结构未知；空错误列表仅表示未提取到明确错误字段，不推断成功、耗时原因、后续请求或服务端状态。';

const object = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const knownString = (value: unknown) => string(value) ? value : null;

/** Read-only overview of canonical nativeRunModelEvidence; all paths address that input. */
export function nativeRunFacts(value: unknown): NativeRunFacts | null {
  if (!object(value) || value.evidenceKind !== 'native_agent_call') return null;
  const raw = object(value.rawResponse) ? value.rawResponse : null;
  const run = raw && object(raw.raw_run) ? raw.raw_run : null;
  const explicitErrors: ExplicitError[] = [];
  const addError = (candidate: unknown, sourcePath: string, kind: ExplicitError['kind']) => {
    if (string(candidate)) explicitErrors.push({ sourcePath, kind, value: candidate });
  };
  for (const [source, path] of [[value, '$'], [raw, '$.rawResponse'], [run, '$.rawResponse.raw_run']] as const) {
    if (!source) continue;
    addError(source.error, `${path}.error`, 'message');
    addError(source.error_type, `${path}.error_type`, 'type');
  }

  const eventGroups = new Map<string, EventGroup>();
  const receipts = Array.isArray(value.receipts) ? value.receipts : null;
  const knownReceipts = receipts !== null && receipts.every(object);
  if (knownReceipts) for (const [index, receipt] of receipts.entries()) {
    const fields = { action: knownString(receipt.action), type: knownString(receipt.type), status: knownString(receipt.status) };
    const key = JSON.stringify(fields), group = eventGroups.get(key) ?? { ...fields, count: 0, sourcePaths: [] };
    group.count++; group.sourcePaths.push(`$.receipts[${index}]`); eventGroups.set(key, group);
  }

  const messages = run && Array.isArray(run.messages) ? run.messages : null;
  // Count recorded responses, not request entries or a server's possible calls.
  const knownMessages = messages !== null && messages.every(message => object(message)
    && (message.kind === 'request' || message.kind === 'response') && Array.isArray(message.parts));
  const responsePaths: string[] = [], toolGroups = new Map<string, ToolProposalGroup>();
  let knownProposals = knownMessages, proposalCount = 0;
  if (knownMessages) for (const [messageIndex, item] of messages!.entries()) {
    const message = item as JsonObject, parts = message.parts as unknown[];
    const messagePath = `$.rawResponse.raw_run.messages[${messageIndex}]`;
    if (message.kind === 'response') {
      responsePaths.push(messagePath);
      for (const [partIndex, part] of parts.entries()) {
        // This adapter recognizes the text and named tool-call response parts
        // present in the archived BankSupport/Pydantic messages. Other shapes
        // cannot establish a complete tool proposal count.
        if (!object(part) || !['text', 'tool-call'].includes(String(part.part_kind))) { knownProposals = false; continue; }
        if (part.part_kind !== 'tool-call') continue;
        if (!string(part.tool_name)) { knownProposals = false; continue; }
        const group = toolGroups.get(part.tool_name) ?? { toolName: part.tool_name, count: 0, sourcePaths: [] };
        proposalCount++; group.count++; group.sourcePaths.push(`${messagePath}.parts[${partIndex}]`);
        toolGroups.set(part.tool_name, group);
      }
    } else for (const [partIndex, part] of parts.entries()) {
      // Preserve only explicit validation error fields in known retry feedback.
      if (!object(part) || part.part_kind !== 'retry-prompt' || !Array.isArray(part.content)) continue;
      for (const [errorIndex, error] of part.content.entries()) {
        if (!object(error)) continue;
        const path = `${messagePath}.parts[${partIndex}].content[${errorIndex}]`;
        addError(error.type, `${path}.type`, 'type'); addError(error.msg, `${path}.msg`, 'message');
      }
    }
  }

  const reply = value.finalReply;
  // Availability is only the mapped field's presence, never correctness or
  // completion. In particular, internal text responses do not fill a null reply.
  const available = !Object.hasOwn(value, 'finalReply') || reply === undefined ? null
    : reply === null ? false : typeof reply === 'string' ? !!reply.trim()
      : ['object', 'number', 'boolean'].includes(typeof reply) ? true : null;
  return {
    schema: 'shijinshi.native-run-facts.v1', runId: knownString(value.id),
    status: { value: knownString(value.status), sourcePath: '$.status' }, explicitErrors,
    finalReply: { available, sourcePath: '$.finalReply' },
    recordedEvents: { count: knownReceipts ? receipts.length : null, sourcePath: '$.receipts', groups: knownReceipts ? [...eventGroups.values()] : null },
    modelMessages: { schema: knownMessages ? 'pydantic-ai-kind-parts' : null, sourcePath: '$.rawResponse.raw_run.messages',
      responseCount: knownMessages ? responsePaths.length : null, responsePaths: knownMessages ? responsePaths : null,
      toolCallProposalCount: knownProposals ? proposalCount : null, toolCallProposalsByName: knownProposals ? [...toolGroups.values()] : null },
  };
}
