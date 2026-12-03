"""Local text extraction only. No document macros, attachments, or links run."""
import json
from pathlib import Path
import sys
import zipfile
import xml.etree.ElementTree as ET


def extract(path, extension):
    if path.stat().st_size > 8000000:
        raise ValueError("原件超过 8MB")
    if extension == "docx":
        with zipfile.ZipFile(path) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > 3000000:
                raise ValueError("Word 正文展开后过大，请分章节提交")
            raw = archive.read(info)
            if b"<!DOCTYPE" in raw or b"<!ENTITY" in raw:
                raise ValueError("不支持包含实体定义的文档")
            root = ET.fromstring(raw)
            text = "\n".join("".join(p.itertext()) for p in root.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"))
    elif extension == "pdf":
        from pypdf import PdfReader
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise ValueError("请提交未加密的脱敏 PDF")
        if len(reader.pages) > 50:
            raise ValueError("PDF 超过 50 页，请按章节拆分")
        text = "\n\n".join(f"[原 PDF 第 {i+1} 页]\n" + (page.extract_text() or "") for i, page in enumerate(reader.pages))
        if not any((page.extract_text() or "").strip() for page in reader.pages):
            raise ValueError("PDF 未提取到文字；扫描件请先进行 OCR")
    else:
        raise ValueError("仅支持 PDF 和 DOCX")
    if not text.strip() or len(text.encode()) > 204800:
        raise ValueError("提取文字为空或超过 200KB，请按章节拆分；未截断保存")
    return text

if __name__ == "__main__":
    try:
        result = {"text": extract(Path(sys.argv[1]), sys.argv[2])}
    except Exception as exc:
        result = {"error": str(exc) if isinstance(exc, ValueError) else "文档格式无法读取，请导出为标准 PDF、DOCX 或文本后重试"}
    Path(sys.argv[3]).write_text(json.dumps(result, ensure_ascii=False))
