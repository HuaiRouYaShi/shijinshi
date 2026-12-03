import { readableEvidence, renderEvidenceMarkdown, evidencePreview, evidencePreviewKey } from '../../lib/customer-language';

export default function EvidenceQuote({ quote, title, sourceText }: { quote: string; title: string; sourceText?: string }) {
  const display = readableEvidence(quote, true);
  const lines = renderEvidenceMarkdown(quote, sourceText);
  const blocks: Array<{ code: boolean; text: string }> = [];
  let code: string[] | null = null;
  const unescape = (text: string) => text.replace(/\\([\\`*_{}\[\]<>()#|!])/g, '$1');
  for (const line of lines) {
    if (/^```/.test(line)) {
      if (code) { blocks.push({ code: true, text: code.join('\n') }); code = null; }
      else code = [];
    } else if (code) code.push(line);
    else blocks.push({ code: false, text: unescape(line) });
  }
  if (code) blocks.push({ code: true, text: code.join('\n') });
  return <blockquote className="customer-evidence"><cite>{title}{display.partial ? ' · 不完整结构化片段' : display.structured ? ' · 原字段的中文展示' : ' · 原文摘录'}</cite>
    {display.partial && <p>字段所属的工具或环境需核对完整材料，不能据此判断未显示的内容不存在。</p>}
    {blocks.map((block, index) => block.code ? <pre key={index}><code>{block.text}</code></pre> : <p key={index}>{block.text}</p>)}
  </blockquote>;
}


type QuoteSource = { evidenceId: string; quote: string; title: string };
export function EvidenceQuoteList({ sources, focus, sourceTextFor }: { sources: QuoteSource[]; focus: string; sourceTextFor: (source: QuoteSource) => string | undefined }) {
  const shown = new Set<string>();
  return <>{sources.map((source, index) => {
    const sourceText = sourceTextFor(source), preview = evidencePreview(source.quote, focus, sourceText);
    const key = evidencePreviewKey(source.evidenceId, preview), repeated = shown.has(key);
    shown.add(key);
    const text = 'code' in preview && preview.code ? '代码原文见下方展开。' : 'table' in preview && preview.table ? '表格原文见下方展开。' : preview.text;
    return <div className="customer-evidence" key={index}>
      <p>{repeated ? '同一记录的这段解释已在前文列出；本条原始引文仍保留在下方。' : `${preview.supplemental ? '同次记录补充说明：' : '原文预览：'}${text}`}</p>
      <details><summary>原始引文 {index + 1} · {source.title}</summary><EvidenceQuote quote={source.quote} title={source.title} sourceText={sourceText} /></details>
    </div>;
  })}</>;
}
