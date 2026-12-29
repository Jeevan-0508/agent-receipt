#!/usr/bin/env python3
"""Deterministic source-only local pilot archive; no install or deployment."""
import hashlib
import json
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

def main():
    if len(sys.argv) != 3:
        raise ValueError("use: archive-pilot-release.py STAGED_DIR NEW_ZIP")
    root, dest = Path(sys.argv[1]).resolve(strict=True), Path(sys.argv[2]).absolute()
    if not root.is_dir() or dest.exists() or dest.is_relative_to(root):
        raise ValueError("separate fresh archive required")
    manifest = json.loads((root / "release-manifest.json").read_text())
    if manifest.get("profile") != "agent-receipt.local-pilot-release-manifest.v1":
        raise ValueError("invalid manifest")
    listed = {row["path"]: row for row in manifest["files"]}
    actual = {}
    for p in root.rglob("*"):
        if p.is_symlink():
            raise ValueError("symlink not permitted")
        if p.is_dir():
            continue
        rel = p.relative_to(root).as_posix()
        if rel == "release-manifest.json":
            continue
        if rel not in listed or not p.is_file():
            raise ValueError("unexpected file")
        data = p.read_bytes()
        record = listed[rel]
        if len(data) != record["size"] or hashlib.sha256(data).hexdigest() != record["sha256"]:
            raise ValueError("integrity mismatch")
        actual[rel] = data
    if set(actual) != set(listed):
        raise ValueError("incomplete distribution")
    actual["release-manifest.json"] = (root / "release-manifest.json").read_bytes()
    with ZipFile(dest, "x", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(actual.items()):
            info = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    print(hashlib.sha256(dest.read_bytes()).hexdigest())

if __name__ == "__main__":
    main()
