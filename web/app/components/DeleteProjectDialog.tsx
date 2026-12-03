"use client";

import { useEffect, useRef, useState } from "react";

export default function DeleteProjectDialog({ name, onConfirm, onClose }: {
  name: string;
  onConfirm: () => string | null | Promise<string | null>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    cancel.current?.focus();
    return () => { element.close(); if (previous?.isConnected) previous.focus(); };
  }, []);

  return <dialog ref={dialog} className="delete-project-dialog" aria-labelledby="delete-project-title" aria-describedby="delete-project-description" onCancel={onClose}>
    <p className="delete-project-eyebrow">本机项目</p>
    <h2 id="delete-project-title">删除“{name}”？</h2>
    <p id="delete-project-description">这个项目的材料、检查记录和结果将从当前浏览器删除，无法撤销。其他项目和已下载的文件不受影响；本机服务中保存的测试恢复记录和攻击方案不会随浏览器项目一起删除。</p>
    {error && <p className="delete-project-error" role="alert">{error}</p>}
    <div className="delete-project-dialog-actions">
      <button ref={cancel} onClick={onClose}>保留项目</button>
      <button className="confirm-project-delete" disabled={saving} onClick={async () => { setSaving(true); try { const message = await onConfirm(); if (message) setError(message); else onClose(); } finally { setSaving(false); } }}>确认删除</button>
    </div>
  </dialog>;
}
