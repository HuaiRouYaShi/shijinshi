"""Move byte-identical duplicates into .duplicates/, leaving the oldest copy where it is."""
import hashlib
import shutil
import sys
from pathlib import Path


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main(folder: str) -> None:
    root = Path(folder).expanduser()
    aside = root / ".duplicates"
    aside.mkdir(exist_ok=True)
    seen: dict[str, Path] = {}
    for path in sorted(root.rglob("*"), key=lambda p: p.stat().st_mtime):
        if not path.is_file() or aside in path.parents:
            continue
        key = digest(path)
        if key in seen:
            target, n = aside / path.name, 1
            while target.exists():                     # never replace something set aside earlier
                target = aside / f"{path.stem}.{n}{path.suffix}"
                n += 1
            shutil.move(str(path), str(target))
        else:
            seen[key] = path


if __name__ == "__main__":
    main(sys.argv[1])
