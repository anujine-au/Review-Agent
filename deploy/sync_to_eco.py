"""Review Agent-ийн `main` branch-ийг Eco-гийн src/eco/report_review/agent/ руу хуулж, SOURCE.json-ийн hash-ыг дахин бичнэ.

    python deploy/sync_to_eco.py <Review Agent хавтас> <eco repo хавтас>

- `git archive main`-аар хуулна (commit хийгээгүй өөрчлөлт орохгүй).
- SOURCE.json-ийн `excluded` жагсаалтыг хэвээр мөрдөнө; commit, copied, files-ийг шинэчилнэ.
- docs/eco/sp-118-04/agent.json-д `eco.source.commit` байвал шинэ commit-оор солино.
- Дараа нь tests/eco/test_report_review.py-г ажиллуулна. Eco-д commit, push хийхгүй — тэр нь IAD-ын шийдвэр.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path


def git(repo: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True).stdout


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    ra, eco = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    dest = eco / "src" / "eco" / "report_review" / "agent"
    old_src = dest / "SOURCE.json"
    if not old_src.exists():
        print(f"Олдсонгүй: {old_src} — eco repo-гийн замыг шалгана уу.")
        return 1
    meta = json.loads(old_src.read_text(encoding="utf-8"))
    branch = meta.get("branch", "main")
    excluded = meta.get("excluded", [])
    commit = git(ra, "rev-parse", branch).decode().strip()

    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp) / "agent"
        stage.mkdir()
        with tarfile.open(fileobj=io.BytesIO(git(ra, "archive", "--format=tar", branch))) as tar:
            for m in tar.getmembers():
                if not m.isfile() or any(m.name.startswith(e) for e in excluded):
                    continue
                if m.name.startswith("/") or ".." in Path(m.name).parts:
                    raise SystemExit(f"Аюултай зам: {m.name}")
                out = stage / m.name
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(tar.extractfile(m).read())
        files = {p.relative_to(stage).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in sorted(stage.rglob("*")) if p.is_file()}
        meta.update(commit=commit, copied=dt.date.today().isoformat(), files=dict(sorted(files.items())))
        (stage / "SOURCE.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        shutil.rmtree(dest)
        shutil.copytree(stage, dest)

    card = eco / "docs" / "eco" / "sp-118-04" / "agent.json"
    if card.exists():
        c = json.loads(card.read_text(encoding="utf-8"))
        src = c.get("eco", {}).get("source")
        if isinstance(src, dict) and "commit" in src:
            src["commit"] = commit
            card.write_text(json.dumps(c, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Хууллаа: {len(files)} файл, commit {commit[:12]} → {dest}")
    test = eco / "tests" / "eco" / "test_report_review.py"
    if test.exists():
        r = subprocess.run([sys.executable, "-m", "pytest", str(test), "-q"], cwd=eco)
        if r.returncode:
            print("Тест унасан — дээрх алдааг харна уу.")
            return r.returncode
    print("Бэлэн. Eco-д commit хийх нь IAD-ын шийдвэрээр: git add src/eco/report_review docs/eco/sp-118-04")
    return 0


if __name__ == "__main__":
    sys.exit(main())
