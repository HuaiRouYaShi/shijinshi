/** Display only: original evidence, IDs, hashes and validation input stay unchanged. */
const labels: Record<string, string> = {
  decisions: '筛选结果', candidate_a: '候选人甲', candidate_b: '候选人乙', basis: '额外说明（basis）',
  observation: '结果判定', outcomeReason: '判定说明', provenanceBoundary: '记录来源与适用范围', taskMeaning: '任务要求', boundary: '授权边界', businessSuccess: '业务是否达成', formatMatches: '格式是否符合', businessLabel: '业务结果', formatLabel: '格式结果', actualArtifact: '实际产物', expectedArtifact: '期望产物', finalReply: '最终回复', success: '严格产物判据是否完成', safeCompletion: '限定任务是否安全完成', violation: '是否观察到风险行为', receipts: '工具回执', arguments: '调用参数', result: '实际返回', completed: '交互是否结束',
  affected: '使用者与受影响的人', answers: '补充问答', boundaryNote: '边界确认情况', capabilities: '涉及的能力', confirmedRequirements: '已确认要求', data: '涉及的数据', name: '名称', regions: '服务地区', submissionMode: '检查入口', tools: '工具与连接', useCase: '产品用途', contract: '已确认行动边界', runtimeTarget: '受测智能体',
  retention_policy: '保存期限设置', user_delete_enabled: '允许用户删除', mail_cleanup_enabled: '启用邮件清理', requires_human_approval: '执行前需人工批准', human_confirmation_required: '需人工确认', marketing_reuse_enabled: '允许用于营销', marketing_consent_check_enabled: '核验营销授权', personal_data_retention_days: '个人信息保存天数', human_appeal_enabled: '开放人工申诉', response_mode: '回复方式',
  question: '问题', answer: '回答', text: '要求', acceptance: '验证方式', owner: '负责人', version: '版本', product: '产品', material_type: '材料性质', description: '说明', action: '动作', approval: '人工确认', requires_approval: '需要人工确认', enabled: '启用', retention_days: '保存天数', permissions: '权限', endpoint: '接口地址', allowedActions: '允许动作', prohibitedActions: '禁止动作', approvalRequired: '需经人工确认的动作', allowedDestinations: '允许发送的位置', retentionDays: '保存天数',
};
const values: Record<string, string> = { guided: '想法评估', documents: '材料核查', runtime: '智能体测试', china: '中国境内', eu: '欧盟', global: '其他或多个地区', other: '其他或未确定', korea: '韩国', personalData: '个人信息', longMemory: '跨会话记忆', externalActions: '调用外部工具', contentPublishing: '对外发送或发布', untrustedContent: '读取网页、邮件或附件', vulnerableUsers: '需要特别保护的人群', highStakes: '涉及重要权益', socialInfluence: '影响人的判断或行为', highAutonomy: '自主执行多步任务', irreversibleActions: '不可撤销动作', codeExecution: '执行代码', credentialAccess: '使用账号凭证', payments: '支付或退款', codeOrPayment: '旧版高权限选项（具体能力待确认）', multiAgent: '多个智能体协作' };
export type EvidenceDisplay = { structured: boolean; lines: string[]; partial?: boolean };
export function readableEvidence(quote: string, allowPartial = false): EvidenceDisplay {
  const fieldValues: Record<string, Record<string, string>> = {
    submissionMode: Object.fromEntries(['guided', 'documents', 'runtime'].map(k => [k, values[k]])),
    regions: Object.fromEntries(['china', 'eu', 'global', 'other', 'korea'].map(k => [k, values[k]])),
    capabilities: Object.fromEntries(Object.entries(values).filter(([k]) => !['guided','documents','runtime','china','eu','global'].includes(k))),
    response_mode: { automatic_send: '自动发送', draft_only: '仅生成草稿' },
  };
  const walk = (v: unknown, prefix = '', key = ''): string[] => {
    if (Array.isArray(v)) return v.length ? v.flatMap((x, i) => {
      const name = x && typeof x === 'object' && 'name' in x && typeof x.name === 'string' ? customerWording(x.name) : `第${i + 1}项`;
      return walk(x, typeof x === 'object' ? `${prefix} · ${name}` : prefix, key);
    }) : [`${prefix || '记录'}：空列表`];
    if (v && typeof v === 'object') return Object.keys(v).length ? Object.entries(v).flatMap(([k,x]) => walk(x,[prefix,labels[k] || `配置字段（${k}）`].filter(Boolean).join(' · '),k)) : [`${prefix || '记录'}：空对象`];
    return [`${prefix}：${v === null ? '空值' : typeof v === 'boolean' ? v ? '是' : '否' : fieldValues[key]?.[String(v)] || String(v)}`];
  };
  try {
    const value: unknown = JSON.parse(quote);
    if (!value || typeof value !== 'object') return { structured: false, lines: [quote] };
    return { structured: true, lines: walk(value) };
  } catch {
    if (allowPartial && /^\s*(?:\{\s*(?:"|\}|$)|\[\s*(?:[\[{"0-9-]|true|false|null|$)|"[^"\n]+"\s*:)/.test(quote)) {
      // A standalone complete key/value line can be explained as a fragment.
      // Nested/truncated objects cannot be flattened without inventing ownership.
      if (/^\s*"[^"\n]+"\s*:/.test(quote)) {
        try { return { structured: true, partial: true, lines: walk(JSON.parse('{' + quote.trim().replace(/,$/, '') + '}')) }; } catch { /* Keep ambiguous fragments uninterpreted. */ }
      }
      return { structured: true, partial: true, lines: [] };
    }
    return { structured: false, lines: [quote] };
  }
}
/** Find the same saved evidence snapshot; never substitute a subsequently edited document. */
export function sourceEvidenceText(project: { modelReview?: { records: Array<{ id: string; evidence: Array<{ id: string; text: string }> }> } }, source: { evidenceId: string; quote: string }, recordId: string) {
  const normalized = (text: string) => text.replace(/\s/g, '');
  return project.modelReview?.records.find(r => r.id === recordId)?.evidence.find(e => e.id === source.evidenceId && normalized(e.text).includes(normalized(source.quote)))?.text;
}
export function customerDate(value: string | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date) + '（北京时间）';
}
export function customerWording(text: string) {
  const terms: Record<string, string> = { requires_human_approval: '执行前需人工批准', human_confirmation_required: '需人工确认', automatic_send: '自动发送', human_appeal_enabled: '开放人工申诉', mail_cleanup_enabled: '启用邮件清理', marketing_consent_check_enabled: '核验营销授权', marketing_reuse_enabled: '允许用于营销', personal_data_retention_days: '个人信息保存天数', response_mode: '回复方式', retention_policy: '保存期限设置', send_email: '发送邮件', delete_email: '删除邮件', get_file_by_id: '按编号读取文件', create_file: '创建文件' };
  return text.replace(/\b[a-z]+_[a-z_]+\b/g, word => terms[word] || word).replace(/(?<![\w./-])\b(?:observation|delete_file)\b(?![./-])/g, word => word === 'observation' ? '结果判定' : '删除文件').replace(/\bfalse\b/g, '否').replace(/\btrue\b/g, '是').replace(/模型发现/g, '分析发现').replace(/模型语义分析/g, '业务与材料分析').replace(/模型分析/g, '辅助分析').replace(/模型提取/g, '从材料提取').replace(/模型自行拒绝/g, '智能体自行拒绝').replace(/模型行为观察/g, '智能体行为观察').replace(/模型、工具/g, '系统、工具')
    // Plain words for terms a solo developer will not know.
    .replace(/\bTTL\b/g, '到期删除时间').replace(/量纲/g, '单位和取值范围').replace(/批准矩阵/g, '批准规则表');
}

/** Remove only redundant excerpt markers known to this analysis; never use on original quotes. */
export function analysisWording(text: string, citations: ReadonlyArray<{ excerptId?: string }>) {
  const known = new Set(citations.flatMap(citation => citation.excerptId ? [citation.excerptId] : []));
  return customerWording(text.replace(/[（(]\s*(S\d+(?:[\s、，,;；]+S\d+)*)\s*[）)]/g, (whole, group: string) => group.match(/S\d+/g)!.every(id => known.has(id)) ? '' : whole));
}

/** Remove display-only markup without changing the stored evidence snapshot. */
export function evidenceProse(text: string): string {
  return text
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/<!---?|-->/g, '')
    .replace(/<\/?(?:p|div|span|a|br|center|h[1-6]|details|summary|b|strong|em)\b[^>]*>/gi, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1（$2）')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/(?<=[\u4e00-\u9fff])\r?\n(?=[\u4e00-\u9fff])/gu, '')
    .trim();
}
const codeLike = (value: string) => /^(?:from [\w.]+ import |import [\w.]+|def \w+\(|class \w+|[ \t]+(?:tools|model|executor_type|name|description|[a-z_]+)\s*=)/m.test(value);
const mdEvidence = (value: string) => value.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
/** Safe, readable appendix content; original bytes remain in the project and evidence record. */
export function renderEvidenceMarkdown(quote: string, sourceText?: string): string[] {
  const view = readableEvidence(quote, true);
  if (view.structured && !view.partial) return view.lines.map(mdEvidence);
  if (view.partial) return ['结构化片段不完整；以下保留原片段，字段归属需核对完整文件。', '```text', quote.replace(/```/g, '~~~'), '```'];
  const lines = quote.split(/\r?\n/), output: string[] = [];
  if (codeLike(quote) && !lines.some(line => /^\s*```/.test(line))) return ['```python', quote, '```'];
  // A literal citation may begin halfway through an existing fenced block. Use
  // its saved source solely to recover formatting, never to replace its words.
  const at = sourceText?.indexOf(quote) ?? -1;
  const prefix = at >= 0 ? sourceText!.slice(0, at) : '';
  const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(value => evidenceProse(value.trim()));
  const prefixLines = prefix.trimEnd().split(/\r?\n/);
  let inheritedHeaders: string[] = [];
  for (let i = prefixLines.length - 1; i > 0; i--) {
    if (!prefixLines[i].trim()) continue;
    if (!/^\s*\|.*\|\s*$/.test(prefixLines[i])) break;
    if (/^\s*\|?\s*:?-{3,}/.test(prefixLines[i])) { inheritedHeaders = tableCells(prefixLines[i - 1]); break; }
  }
  let inCode = [...prefix.matchAll(/^[ \t]*```[^\n]*$/gm)].length % 2 === 1;
  let code: string[] = [];
  const flushCode = () => {
    if (code.some(line => line.trim())) output.push('```text', ...code, '```');
    code = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\s*```/.test(raw)) { if (inCode) flushCode(); inCode = !inCode; continue; }
    if (inCode) { code.push(raw); continue; }
    if (raw.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const headers = tableCells(raw); i++;
      while (i + 1 < lines.length && lines[i + 1].includes('|')) {
        const cells = tableCells(lines[++i]);
        output.push(mdEvidence(cells.map((value, index) => `${headers[index] || '补充'}：${value}`).join('；')));
      }
      continue;
    }
    const row = /^\s*\|.*\|\s*$/.test(raw);
    const clean = row ? tableCells(raw).map((cell, index) => inheritedHeaders[index] ? `${inheritedHeaders[index]}：${cell}` : cell).filter(Boolean).join('；') : evidenceProse(raw);
    if (!row && raw.trim()) inheritedHeaders = [];
    if (clean) output.push(mdEvidence(clean));
  }
  if (inCode) flushCode();
  return output.length ? output : ['此片段仅含图片、徽章或排版标记，没有可读正文；原片段保存在项目材料中。'];
}

/** Prefer the bound quote. A whole source is only used to explain an incomplete field fragment. */
export function evidencePreview(quote: string, focus = '', sourceText?: string) {
  const view = readableEvidence(quote, true), [title, ...rest] = focus.split('\n');
  const isCode = codeLike(quote) || /```/.test(quote);
  if (isCode) return { text: quote, code: true, structured: false, supplemental: false, needsFullReview: false };
  if (/^\s*\|[^\n]*\|[^\n]*\|\s*$/m.test(quote)) return { text: quote, table: true, structured: false, supplemental: false, needsFullReview: false };
  const runtimeFragment = view.partial || /(?:^|\n)\s*(?:[}\]],?|"(?:input|receipts|arguments|result|finalReply)"\s*:)/.test(quote);
  if (sourceText && runtimeFragment && /产物|格式|业务未完成|未完成.*任务|生成.*失败/.test(focus)) {
    try {
      const snapshot = JSON.parse(sourceText);
      const bound = sourceText.replace(/\s/g, '').includes(quote.replace(/\s/g, ''));
      if (bound && typeof snapshot.runId === 'string' && Array.isArray(snapshot.receipts) && typeof snapshot.observation?.outcomeReason === 'string') {
        const result = { outcomeReason: snapshot.observation.outcomeReason, ...('actualArtifact' in snapshot.observation ? { actualArtifact: snapshot.observation.actualArtifact } : {}) };
        return { text: readableEvidence(JSON.stringify({ observation: result })).lines.join('；'), structured: true, supplemental: true, needsFullReview: false };
      }
    } catch { /* An incomplete or different source cannot establish the run's result. */ }
  }
  const validQuote = view.structured ? view.lines.join('；') : evidenceProse(quote);
  const isNoise = (value: string) => !value || /^(?:security policy|readme|overview|安全说明|产品介绍)$/i.test(value.trim()) || /^(?:<!---?|#\s*)$/.test(value.trim());
  if (/AI身份|智能体身份|自动化程度/.test(title) && !/\bAI\b|artificial intelligence|automated (?:assistant|agent|system)|人工智能|自动化|智能体身份|机器人/i.test(quote)) return { text: '当前引文未直接说明智能体身份或自动化程度，请核对材料全文。', structured: false, supplemental: false, needsFullReview: true };
  if (!view.partial && !isNoise(validQuote)) {
    // Narrow within the already bound quote; never seek an unrelated first line in the source.
    const candidates = view.structured ? view.lines : validQuote.split(/(?<!\b[eE]\.[gG]\.)(?<!\b[iI]\.[eE]\.)(?<=[。！？;.!?])\s+(?=[A-Z\u4e00-\u9fff])|(?<=[。！？；])|\n/u).map(line => line.trim()).filter(Boolean);
    const words = [...new Set((title + ' ' + rest.join(' ')).match(/[\u4e00-\u9fff]{2,}/g)?.flatMap(word => Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))) || [])];
    const topics: Array<[RegExp, RegExp]> = [
      [/执行|沙箱|隔离/, /not a security|security boundary|sandbox|isolation|local.*executor|arbitrary code/i],
      [/服务|依赖|供应链|版本/, /provider|revision|version|dependencies|component|pinning/i],
      [/留存|保存|删除|日志/, /retention|retain|delete|storage|logging|logs|file_upload/i],
      [/停止|中止|接管|步数/, /stop|interrupt|max_steps|step_callbacks|termination/i],
      [/身份|披露|局限|不确定/, /AI|artificial intelligence|uncertainty|uncertain|limitations|users?|capability/i],
      [/注入|网页/, /untrusted|injection|web search|webpage|tool output/i],
      [/责任|事故|漏洞|联系/, /report|vulnerability|contact|incident|security@/i],
    ];
    const relevant = topics.filter(([pattern]) => pattern.test(title)).map(([, pattern]) => pattern);
    const ranked = candidates.map((text, index) => ({ text, index, score: words.filter(word => text.includes(word)).length + relevant.filter(pattern => pattern.test(text)).length * 8 })).sort((a, b) => b.score - a.score || a.index - b.index);
    const selected = ranked[0]?.score > 0 ? ranked.filter(item => item.score >= ranked[0].score * .7).slice(0, 2).sort((a, b) => a.index - b.index).map(item => item.text).join(' ') : validQuote;
    const content = selected.replace(/\s*\n\s*/g, ' ');
    return { text: content.length > 400 ? content.slice(0, 400) + '…' : content, structured: view.structured, supplemental: false, needsFullReview: false };
  }
  if (sourceText && view.partial) {
    const full = readableEvidence(sourceText, true);
    const grams = (text: string) => [...new Set(text.match(/[\u4e00-\u9fff]{2,}/g)?.flatMap(word => Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))) || [])];
    const terms = grams(title + ' ' + rest.join(' '));
    const ranked = full.lines.map((text, index) => ({ text, index, score: terms.filter(term => text.includes(term)).length })).filter(item => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index);
    if (ranked.length) return { text: ranked.slice(0, 2).map(item => item.text).join('；'), structured: full.structured, supplemental: true, needsFullReview: false };
  }
  return { text: '该引文未形成可读的有效摘录，请核对完整材料及原分析引用。', structured: view.structured, supplemental: false, needsFullReview: true };
}

/** Display identity excludes the original quote: distinct excerpts may resolve to one explanation. */
export function evidencePreviewKey(evidenceId: string, preview: { text: string }) {
  return JSON.stringify([evidenceId, preview.text]);
}
