#!/usr/bin/env python3
"""
多省考情与数据注册表共享工具模块（scripts/province_utils.py）

职责：
1. 统一定义项目根目录与数据输出路径常量
2. 提供严格 JSON 读写（禁用 NaN/Infinity）、分位数计算、地市统计聚合、分数分布桶构建
3. 提供 app/public/data/provinces.json 的规范读写与增量注册工具，使新省份（如 liaoning、zhejiang）可即插即用
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_DIR = ROOT_DIR.parent
PUBLIC_DIR = ROOT_DIR / "app" / "public"
DATA_DIR = PUBLIC_DIR / "data"
PROVINCES_INDEX_PATH = DATA_DIR / "provinces.json"

DEFAULT_SCORE_BUCKETS: list[tuple[int, int, str]] = [
    (100, 110, "100-110"),
    (110, 120, "110-120"),
    (120, 130, "120-130"),
    (130, 140, "130-140"),
    (140, 150, "140-150"),
    (150, 160, "150-160"),
]

DEFAULT_MODULE_WEIGHTS: list[dict[str, Any]] = [
    {"id": "sec1", "name": "政治理论", "count": 20, "weight": 0.7, "gainPerQ": 0.7, "difficulty": "中"},
    {"id": "sec2", "name": "常识判断", "count": 15, "weight": 0.6, "gainPerQ": 0.6, "difficulty": "难"},
    {"id": "sec3", "name": "言语理解", "count": 30, "weight": 0.8, "gainPerQ": 0.8, "difficulty": "中"},
    {"id": "sec4", "name": "数量关系", "count": 10, "weight": 1.0, "gainPerQ": 1.0, "difficulty": "难"},
    {"id": "sec5", "name": "判断推理", "count": 30, "weight": 0.9, "gainPerQ": 0.9, "difficulty": "中"},
    {"id": "sec6", "name": "资料分析", "count": 15, "weight": 1.067, "gainPerQ": 1.07, "difficulty": "易提分"},
]


def resolve_input_path(*candidates: Path) -> Path:
    """按候选顺序返回首个存在的输入路径，均不存在时返回首项以便明确报错路径。"""
    for path in candidates:
        if path.exists():
            return path
    return candidates[0]


def load_strict_json(path: Path) -> dict[str, Any]:
    """严格读取 JSON，显式拒绝 NaN / Infinity 等非法数值常量。"""

    def reject_const(val: str) -> None:
        raise ValueError(f"{path.name} 包含非法 JSON 数值常量: {val}")

    text = path.read_text(encoding="utf-8")
    return json.loads(text, parse_constant=reject_const)


def write_json(path: Path, payload: Any, *, compact: bool = False) -> float:
    """写入 UTF-8 JSON（allow_nan=False），返回文件体积（KB）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    else:
        text = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    path.write_text(text, encoding="utf-8")
    return path.stat().st_size / 1024.0


def clean_major(raw_major: Any, max_len: int = 48) -> str:
    """清洗专业要求字段，统一空值/不限，并对超长列表截断以控制 JSON 体积。"""
    s = re.sub(r"\s+", " ", str(raw_major or "").strip())
    if not s or s in ("不限", "专业不限"):
        return "不限"
    if len(s) > max_len:
        return s[: max_len - 2].rstrip("、，,；;") + "等"
    return s


def deterministic_jitter(seed_str: str, amplitude: float = 1.6) -> float:
    """基于 MD5 的确定性 [-amplitude, +amplitude] 微扰，保证多次构建结果幂等。"""
    h = int(hashlib.md5(seed_str.encode("utf-8")).hexdigest()[:8], 16)
    norm = (h / 0xFFFFFFFF) * 2.0 - 1.0
    return norm * amplitude


def percentile(sorted_vals: list[float], p: float) -> float:
    """线性插值计算已升序数组的分位数（保留 1 位小数）。"""
    if not sorted_vals:
        return 0.0
    k = (len(sorted_vals) - 1) * p
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(float(sorted_vals[int(k)]), 1)
    return round(float(sorted_vals[f]) * (c - k) + float(sorted_vals[c]) * (k - f), 1)


def build_score_distribution(
    positions: list[dict[str, Any]],
    buckets: list[tuple[int, int, str]] | None = None,
) -> list[dict[str, Any]]:
    """按给定分数段统计岗位数量与占比，保证首尾桶覆盖全部有效岗位分数。"""
    used_buckets = list(buckets or DEFAULT_SCORE_BUCKETS)
    total = len(positions)
    dist: list[dict[str, Any]] = []
    for idx, (lo, hi, label) in enumerate(used_buckets):
        is_first = idx == 0
        is_last = idx == len(used_buckets) - 1
        if is_first and is_last:
            cnt = total
        elif is_first:
            cnt = sum(1 for p in positions if float(p["entryScore"]) < hi)
        elif is_last:
            cnt = sum(1 for p in positions if float(p["entryScore"]) >= lo)
        else:
            cnt = sum(1 for p in positions if lo <= float(p["entryScore"]) < hi)
        pct = round(cnt / total * 100.0, 1) if total > 0 else 0.0
        dist.append(
            {
                "min": lo,
                "max": hi,
                "label": label,
                "count": cnt,
                "pct": pct,
            }
        )
    return dist


def build_generic_city_stats(
    positions: list[dict[str, Any]],
    city_order: list[str],
    city_meta: dict[str, dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """通用地市进面分分位统计聚合器（确保分位数严格单调递增、无 NaN）。"""
    by_city: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for p in positions:
        city = str(p.get("city") or "").strip()
        if city:
            by_city[city].append(p)

    ordered_cities: list[str] = []
    seen: set[str] = set()
    for c in city_order:
        if c and c not in seen:
            ordered_cities.append(c)
            seen.add(c)
    for c in by_city.keys():
        if c not in seen:
            ordered_cities.append(c)
            seen.add(c)

    meta_map = city_meta or {}
    stats: list[dict[str, Any]] = []

    for city in ordered_cities:
        plist = by_city.get(city, [])
        if not plist:
            continue
        scores = sorted(float(p["entryScore"]) for p in plist)
        official_cnt = sum(1 for p in plist if not p.get("entryScoreEstimated"))
        avg_score = round(sum(scores) / len(scores), 1)
        med_score = percentile(scores, 0.5)
        p25 = percentile(scores, 0.25)
        p75 = percentile(scores, 0.75)
        min_s = round(scores[0], 1)
        max_s = round(scores[-1], 1)

        cm = meta_map.get(city, {})
        total_table_pos = int(cm.get("totalTablePositions") or len(plist))

        raw_comp = cm.get("avgCompetition")
        if raw_comp is None:
            comp_vals = [
                float(p["competitionRatio"])
                for p in plist
                if isinstance(p.get("competitionRatio"), (int, float)) and p["competitionRatio"] > 0
            ]
            avg_comp = round(sum(comp_vals) / len(comp_vals), 1) if comp_vals else None
        else:
            avg_comp = round(float(raw_comp), 1)

        data_note = str(cm.get("dataNote") or "").strip()
        if not data_note:
            est_cnt = len(plist) - official_cnt
            if official_cnt > 0 and est_cnt > 0:
                data_note = f"收录{len(plist)}岗（含{official_cnt}个官方实测进面分样本与{est_cnt}个参考估算岗位）"
            elif official_cnt > 0:
                data_note = f"收录{official_cnt}个公开官方实测进面分岗位样本"
            else:
                data_note = f"收录{len(plist)}个代表性岗位，进面分为公开基线估算参考（非官方实测）"

        item: dict[str, Any] = {
            "city": city,
            "avgEntryScore": avg_score,
            "medianEntryScore": med_score,
            "p25": p25,
            "p75": p75,
            "minEntryScore": min_s,
            "maxEntryScore": max_s,
            "positionCount": len(plist),
            "totalTablePositions": total_table_pos,
            "officialSampleCount": official_cnt,
            "avgCompetition": avg_comp if (avg_comp is not None and avg_comp > 0) else None,
            "dataNote": data_note,
        }
        if isinstance(cm.get("totalRecruitCount"), int) and cm["totalRecruitCount"] > 0:
            item["totalRecruitCount"] = cm["totalRecruitCount"]
        stats.append(item)

    return stats


def load_provinces_registry(path: Path = PROVINCES_INDEX_PATH) -> dict[str, Any]:
    """读取多省注册表 provinces.json；不存在时返回空白骨架。"""
    if path.exists():
        return load_strict_json(path)
    return {
        "version": "1.0",
        "updatedAt": date.today().isoformat(),
        "defaultProvinceId": "fujian",
        "provinces": [],
    }


def upsert_province_entry(
    entry: dict[str, Any],
    *,
    registry_path: Path = PROVINCES_INDEX_PATH,
    updated_at: str | None = None,
) -> dict[str, Any]:
    """向 provinces.json 增量注册或更新指定省份条目，保留其他省份与默认省份顺序。"""
    reg = load_provinces_registry(registry_path)
    pid = str(entry.get("id") or "").strip().lower()
    if not pid:
        raise ValueError("注册省份条目缺少有效 id")

    entry_copy = dict(entry)
    entry_copy["id"] = pid

    provinces = list(reg.get("provinces") or [])
    replaced = False
    for idx, existing in enumerate(provinces):
        if str(existing.get("id") or "").strip().lower() == pid:
            # 保留已生成的离线题库清单路径与 packMeta（若新条目未显式指定）
            existing_paths = existing.get("dataPaths") or {}
            new_paths = dict(entry_copy.get("dataPaths") or {})
            if "packManifest" not in new_paths:
                new_paths["packManifest"] = existing_paths.get("packManifest")
            entry_copy["dataPaths"] = new_paths
            if "packMeta" not in entry_copy:
                entry_copy["packMeta"] = existing.get("packMeta")
            provinces[idx] = entry_copy
            replaced = True
            break
    if not replaced:
        new_paths = dict(entry_copy.get("dataPaths") or {})
        new_paths.setdefault("packManifest", None)
        entry_copy["dataPaths"] = new_paths
        entry_copy.setdefault("packMeta", None)
        provinces.append(entry_copy)

    reg["version"] = str(reg.get("version") or "1.0")
    reg["updatedAt"] = updated_at or date.today().isoformat()
    if not reg.get("defaultProvinceId"):
        reg["defaultProvinceId"] = provinces[0]["id"]
    reg["provinces"] = provinces

    write_json(registry_path, reg, compact=False)
    return reg
