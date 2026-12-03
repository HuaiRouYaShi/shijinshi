import { emptyEvidenceReview, saveUploadedMaterial, type EvidenceReview, type MaterialKind } from './evidence-review.ts';
import type { DemoProject } from './platform-demo';
import { projectContract } from './project-contract.ts';
import { reviewContext } from './review.ts';

export type SelectedMaterial = { file: File; kind: 'unspecified' | MaterialKind };
export const materialUploadCategories = { activity_plan: '科技活动方案', risk_plan: '伦理风险评估与防控应急预案', commitment: '伦理与科研诚信承诺书', other: '其他材料' };
// Keep historical categories readable without presenting them as official requirements.
export const materialKindLabels: Record<MaterialKind, string> = { ...materialUploadCategories, description: '产品与政策说明（原分类）', configuration: '配置与权限（原分类）', test: '测试文档（原分类）' };

type ExtractDocument = (extension: string, file: File, signal?: AbortSignal) => Promise<string>;
const extractDocument: ExtractDocument = async (extension, file, signal) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  const response = await fetch('/api/local-governance/material-text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ extension, data: btoa(binary) }), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '文字提取失败');
  return result.text;
};

// The label is a customer declaration. File extension alone does not establish its business purpose.
export function selectedMaterialKind(kind: SelectedMaterial['kind']): MaterialKind {
  return kind === 'unspecified' ? 'other' : kind;
}

export async function readMaterialBatch(files: SelectedMaterial[], project: DemoProject, options: { signal?: AbortSignal; onFile?: (name: string, index: number, total: number) => void; extractDocument?: ExtractDocument } = {}): Promise<EvidenceReview> {
  if (!files.length || files.length > 10) throw new Error('请一次选择 1—10 份材料');
  let state = project.evidenceReview || emptyEvidenceReview();
  for (const [index, { file, kind }] of files.entries()) {
    options.signal?.throwIfAborted();
    options.onFile?.(file.name, index + 1, files.length);
    try {
      const extension = file.name.split('.').pop()?.toLowerCase() || '';
      let content: string;
      if (['txt', 'md', 'json', 'csv'].includes(extension)) {
        if (file.size > 204800) throw new Error('文本文件每份最多 200KB');
        content = await file.text();
      } else if (['pdf', 'docx'].includes(extension)) {
        if (file.size > 8000000) throw new Error('PDF 或 Word 每份最多 8MB');
        content = await (options.extractDocument || extractDocument)(extension, file, options.signal);
      } else throw new Error('仅接收 TXT、MD、JSON、CSV、PDF 和 DOCX');
      options.signal?.throwIfAborted();
      if (typeof content !== 'string' || !content.trim()) throw new Error('未提取到可读文字，扫描件需先转为文字');
      if (content.includes('\u0000') || content.includes('\uFFFD')) throw new Error('请选择可读的 UTF-8 文本');
      if (new TextEncoder().encode(content).length > 204800) throw new Error('提取文字超过 200KB，请拆分材料；不会截断正文');
      state = saveUploadedMaterial(state, { title: file.name, source: `用户提交：${file.name}（本地提取文字）`, kind: selectedMaterialKind(kind), content, owner: project.team, projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)) });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new Error(`${file.name}：${error instanceof Error ? error.message : '读取失败'}`);
    }
  }
  // Commit once, only after every complete file is readable. Existing material is never mutated.
  return state;
}
