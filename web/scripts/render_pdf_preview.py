"""Rasterize the generated local PDF itself; never substitute report HTML.

The server supplies a private temporary PDF and output directory. No URL,
customer-selected path, renderer executable, or shell command is accepted.
"""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time

from pypdf import PdfReader


def render(source, destination):
    source, destination = Path(source), Path(destination)
    data = source.read_bytes()
    if not data.startswith(b"%PDF-"):
        raise ValueError("Invalid PDF")
    count = len(PdfReader(source).pages)
    if not 1 <= count <= 150:
        raise ValueError("Preview supports 1 to 150 pages")
    # pdftoppm comes from Poppler and is looked up on PATH.
    renderer = shutil.which("pdftoppm")
    if not renderer:
        raise RuntimeError("pdftoppm is unavailable")
    destination.mkdir(exist_ok=True)
    total, started = 0, time.monotonic()
    for page in range(1, count + 1):
        remaining = 50 - (time.monotonic() - started)
        if remaining <= 0:
            raise TimeoutError("PDF preview rendering timed out")
        prefix = destination / f"page-{page}"
        subprocess.run([renderer, "-f", str(page), "-l", str(page), "-singlefile", "-scale-to", "2000", "-png", str(source), str(prefix)], check=True, timeout=min(remaining, 15), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        total += prefix.with_suffix(".png").stat().st_size
        if total > 48 * 1024 * 1024:
            raise ValueError("PDF preview exceeds 48 MB")
    (destination / "manifest.json").write_text(json.dumps({"pages": count, "pdfSha256": hashlib.sha256(data).hexdigest()}), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Expected local PDF and output directory")
    render(sys.argv[1], sys.argv[2])
