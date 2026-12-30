#!/usr/bin/env python3
"""
生成各省离线题库包清单（pack-manifest.json）并同步至 app/public/data/provinces.json。

职责：
1. 遍历 provinces.json 中所有已注册省份：
   - 对具备 hasPapers 或 hasBanks 的省份，扫描其全部试卷 JSON、专项题库 JSON 及实际引用的本地配图资源，
     生成 `app/public/data/provinces/<province_id>/pack-manifest.json`；
   - 基于全部打包文件内容计算确定性 SHA-256 摘要，生成 `YYYYMMDD-<hash8>` 版本号（内容未变则沿用原版本号）；
   - 将 `dataPaths.packManifest` 与 `packMeta` 回写至 `provinces.json`。
   - 对无内置题库的省份（如 liaoning），诚实写入 `dataPaths.packManifest: null` 与 `packMeta: null`。
"""

from __future__ import annotations

import hashlib
import re
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from province_utils import (
    DATA_DIR,
    PROVINCES_INDEX_PATH,
    PUBLIC_DIR,
    load_provinces_registry,
    load_strict_json,
    write_json,
)

ASSET_REF_RE = re.compile(r"(?:\./)?(data/(?:papers|provinces/[^/]+/papers)/assets/[^\s\"'<>)]+)")


def _normalize_rel_path(raw: str) -> str:
    cleaned = str(raw or "").strip().replace("\\", "/")
    if cleaned.startswith("./"):
        cleaned = cleaned[2:]
    return cleaned.lstrip("/")


def _collect_asset_refs_from_obj(obj: Any, out: set[str]) -> None:
    """递归提取试卷/题库 JSON 中的全部本地图片资产相对路径。"""
    if isinstance(obj, str):
        if "assets/" in obj:
            for m in ASSET_REF_RE.finditer(obj):
                out.add(_normalize_rel_path(m.group(1)))
    elif isinstance(obj, list):
        for item in obj:
            _collect_asset_refs_from_obj(item, out)
    elif isinstance(obj, dict):
        for val in obj.values():
            _collect_asset_refs_from_obj(val, out)


def _compute_pack_hash(file_entries: list[dict[str, Any]]) -> str:
    h = hashlib.sha256()
    for entry in file_entries:
        rel_path = entry["path"]
        fs_path = PUBLIC_DIR / rel_path
        h.update(rel_path.encode("utf-8"))
        h.update(b"\0")
        h.update(fs_path.read_bytes())
        h.update(b"\0")
    return h.hexdigest()


def build_province_pack_manifest(prov: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """为单个省份构建 pack-manifest.json，返回 (packMeta, manifestRelPath)。"""
    pid = str(prov.get("id") or "").strip().lower()
    caps = prov.get("capabilities") or {}
    paths = prov.get("dataPaths") or {}

    has_papers = bool(caps.get("hasPapers") and paths.get("papersIndex"))
    has_banks = bool(caps.get("hasBanks") and paths.get("banksIndex"))

    if not has_papers and not has_banks:
        return None, None

    json_rel_paths: set[str] = set()
    asset_rel_paths: set[str] = set()
    paper_count = 0
    bank_module_count = 0

    if has_papers:
        papers_idx_rel = _normalize_rel_path(paths["papersIndex"])
        papers_idx_fs = PUBLIC_DIR / papers_idx_rel
        if not papers_idx_fs.exists():
            raise FileNotFoundError(f"省份 {pid} 试卷索引不存在: {papers_idx_fs}")
        json_rel_paths.add(papers_idx_rel)

        idx_data = load_strict_json(papers_idx_fs)
        papers = idx_data.get("papers") or []
        paper_count = len(papers)
        for meta in papers:
            pfile = _normalize_rel_path(meta.get("file") or "")
            if not pfile:
                continue
            pfs = PUBLIC_DIR / pfile
            if not pfs.exists():
                raise FileNotFoundError(f"省份 {pid} 试卷文件不存在: {pfs}")
            json_rel_paths.add(pfile)
            paper_data = load_strict_json(pfs)
            _collect_asset_refs_from_obj(paper_data, asset_rel_paths)

    if has_banks:
        banks_idx_rel = _normalize_rel_path(paths["banksIndex"])
        banks_idx_fs = PUBLIC_DIR / banks_idx_rel
        if not banks_idx_fs.exists():
            raise FileNotFoundError(f"省份 {pid} 专项题库索引不存在: {banks_idx_fs}")
        json_rel_paths.add(banks_idx_rel)

        bidx_data = load_strict_json(banks_idx_fs)
        modules = bidx_data.get("modules") or []
        bank_module_count = len(modules)
        for mod in modules:
            mfile = _normalize_rel_path(mod.get("file") or "")
            if not mfile:
                continue
            mfs = PUBLIC_DIR / mfile
            if not mfs.exists():
                raise FileNotFoundError(f"省份 {pid} 题库模块不存在: {mfs}")
            json_rel_paths.add(mfile)
            bank_data = load_strict_json(mfs)
            _collect_asset_refs_from_obj(bank_data, asset_rel_paths)

    json_files: list[dict[str, Any]] = []
    for rel in sorted(json_rel_paths):
        fs_path = PUBLIC_DIR / rel
        json_files.append({"path": rel, "size": fs_path.stat().st_size})

    asset_files: list[dict[str, Any]] = []
    for rel in sorted(asset_rel_paths):
        fs_path = PUBLIC_DIR / rel
        if not fs_path.exists() or not fs_path.is_file():
            raise FileNotFoundError(f"省份 {pid} 引用的配图资产不存在: {fs_path}")
        asset_files.append({"path": rel, "size": fs_path.stat().st_size})

    all_entries = json_files + asset_files
    content_hash = _compute_pack_hash(all_entries)
    short_hash = content_hash[:8]

    manifest_rel = f"data/provinces/{pid}/pack-manifest.json"
    manifest_out = DATA_DIR / "provinces" / pid / "pack-manifest.json"

    # 若内容哈希未变且已有清单，保持原 version 与 generatedAt 以确保幂等构建
    existing_version = None
    existing_generated_at = None
    if manifest_out.exists():
        try:
            prev = load_strict_json(manifest_out)
            if prev.get("contentHash") == content_hash and prev.get("version"):
                existing_version = str(prev["version"])
                existing_generated_at = str(prev.get("generatedAt") or "")
        except Exception:
            pass

    version = existing_version or f"{date.today().strftime('%Y%m%d')}-{short_hash}"
    generated_at = existing_generated_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    total_files = len(all_entries)
    total_bytes = sum(e["size"] for e in all_entries)

    manifest_payload = {
        "schemaVersion": "1.0",
        "provinceId": pid,
        "version": version,
        "contentHash": content_hash,
        "generatedAt": generated_at,
        "paperCount": paper_count,
        "bankModuleCount": bank_module_count,
        "assetCount": len(asset_files),
        "totalFiles": total_files,
        "totalBytes": total_bytes,
        "jsonFiles": json_files,
        "assetFiles": asset_files,
    }

    size_kb = write_json(manifest_out, manifest_payload, compact=True)
    pack_meta = {
        "version": version,
        "totalFiles": total_files,
        "totalBytes": total_bytes,
        "paperCount": paper_count,
        "assetCount": len(asset_files),
    }

    print(
        f"[build_pack_manifests] OK ({pid}): version={version}, "
        f"json={len(json_files)}, assets={len(asset_files)}, "
        f"total={total_bytes / (1024 * 1024):.2f}MB, manifest={size_kb:.1f}KB"
    )
    return pack_meta, manifest_rel


def main() -> None:
    registry = load_provinces_registry(PROVINCES_INDEX_PATH)
    provinces = registry.get("provinces") or []
    if not provinces:
        raise RuntimeError(f"{PROVINCES_INDEX_PATH} 中没有已注册省份")

    for prov in provinces:
        data_paths = prov.setdefault("dataPaths", {})
        pack_meta, manifest_rel = build_province_pack_manifest(prov)
        data_paths["packManifest"] = manifest_rel
        prov["packMeta"] = pack_meta

    write_json(PROVINCES_INDEX_PATH, registry, compact=False)
    print(f"[build_pack_manifests] Updated {PROVINCES_INDEX_PATH.relative_to(PUBLIC_DIR.parent)}")


if __name__ == "__main__":
    main()
