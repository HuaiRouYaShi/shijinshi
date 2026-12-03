"use client";
import { useRef } from 'react';
import { materialUploadCategories, type SelectedMaterial } from '../../lib/material-upload';

export default function MaterialFilePicker({ files, onChange, disabled, onError }: { files: SelectedMaterial[]; onChange: (files: SelectedMaterial[]) => void; disabled?: boolean; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return <div className="material-file-picker">
    <label>选择材料（一次最多 10 份）<input ref={input} type="file" multiple accept=".txt,.md,.json,.csv,.pdf,.docx" disabled={disabled} onChange={event => {
      const selected = [...(event.target.files || [])];
      event.target.value = '';
      if (files.length + selected.length > 10) { onError('一次最多选择 10 份材料；已选文件保留，可先移除再添加。'); return; }
      onChange([...files, ...selected.map(file => ({ file, kind: 'unspecified' as const }))]); onError('');
    }} /></label>
    <p className="muted">TXT / MD / JSON / CSV 每份 200KB；PDF / DOCX 每份 8MB，PDF 最多 50 页。扫描件和图片需先转为文字。</p>
    {files.map(({ file, kind }, i) => <div className="material-upload-row" key={`${file.name}-${i}`}><span>{file.name}<small>{Math.ceil(file.size / 1024)} KB · 待读取</small></span><label>材料用途（可选）<select disabled={disabled} value={kind} onChange={e => onChange(files.map((entry, index) => index === i ? { ...entry, kind: e.target.value as SelectedMaterial['kind'] } : entry))}><option value="unspecified" disabled>请选择（可留空）</option>{Object.entries(materialUploadCategories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><button type="button" className="text-button" disabled={disabled} onClick={() => onChange(files.filter((_, index) => index !== i))}>移除</button></div>)}
    {!!files.length && <p className="muted">分类可留空；包含多类内容时选主要用途或“其他材料”。平台按完整正文核对要求，分类不代表材料齐全。测试计划与实际执行结果分别判断。</p>}
  </div>;
}
