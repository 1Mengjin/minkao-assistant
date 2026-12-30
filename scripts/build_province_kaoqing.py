#!/usr/bin/env python3
"""
通用多省考情/考频数据包构建器（scripts/build_province_kaoqing.py）

基于标准化的种子文件（如 `辽宁考情资料/liaoning_kaoqing_seed.json` 与可选 `liaoning_trends_seed.json`）：
1. 严格规范化岗位、地市分位统计、分数段分布与口径诚实性标记（entryScoreEstimated）
2. 输出 `app/public/data/provinces/<province_id>/kaoqing.json`（及可选 `exam_trends.json`）
3. 自动同步注册/更新 `app/public/data/provinces.json`（如实标注 hasKaoqing/hasTrends/hasPapers/hasBanks）
"""

from __future__ import annotations

import argparse
from datetime import date
from pathlib import Path
from typing import Any

from province_utils import (
    DATA_DIR,
    DEFAULT_MODULE_WEIGHTS,
    DEFAULT_SCORE_BUCKETS,
    WORKSPACE_DIR,
    build_generic_city_stats,
    build_score_distribution,
    clean_major,
    load_strict_json,
    upsert_province_entry,
    write_json,
)

# 已知扩展省份种子目录映射（新省份如 zhejiang 只需追加一项配置即可即插即用）
KNOWN_PROVINCE_SEEDS: dict[str, dict[str, Any]] = {
    "liaoning": {
        "id": "liaoning",
        "name": "辽宁省",
        "shortName": "辽宁",
        "seedDir": WORKSPACE_DIR / "辽宁考情资料",
        "kaoqingSeed": "liaoning_kaoqing_seed.json",
        "trendsSeed": "liaoning_trends_seed.json",
    },
}


def _normalize_bool(val: Any, default: bool = False) -> bool:
    if isinstance(val, bool):
        return val
    if isinstance(val, str):
        low = val.strip().lower()
        if low in ("true", "1", "yes", "是"):
            return True
        if low in ("false", "0", "no", "否"):
            return False
    return default


def _normalize_optional_float(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return round(num, 1)


def _normalize_optional_int(val: Any) -> int | None:
    if val is None or val == "":
        return None
    try:
        num = int(float(val))
    except (TypeError, ValueError):
        return None
    return num if num >= 0 else None


def _normalize_score_rule(raw_rule: dict[str, Any] | None) -> dict[str, Any]:
    src = raw_rule if isinstance(raw_rule, dict) else {}
    total_scale = float(src.get("totalScale") or 200)
    converted_scale = float(src.get("convertedScale") or 100)
    scale_divisor = float(src.get("scaleDivisor") or (total_scale / converted_scale))

    raw_weights = src.get("moduleWeights")
    module_weights: list[dict[str, Any]] = []
    if isinstance(raw_weights, list):
        for mw in raw_weights:
            if not isinstance(mw, dict):
                continue
            mid = str(mw.get("id") or "").strip()
            name = str(mw.get("name") or "").strip()
            weight = _normalize_optional_float(mw.get("weight"))
            gain = _normalize_optional_float(mw.get("gainPerQ"))
            eff_w = weight if (weight and weight > 0) else (gain if (gain and gain > 0) else None)
            if not mid or not name or eff_w is None:
                continue
            cnt = _normalize_optional_int(mw.get("count")) or 15
            module_weights.append(
                {
                    "id": mid,
                    "name": name,
                    "count": cnt,
                    "weight": round(float(mw.get("weight") or eff_w), 3),
                    "gainPerQ": round(float(mw.get("gainPerQ") or eff_w), 2),
                    "difficulty": str(mw.get("difficulty") or "中").strip(),
                }
            )
    if not module_weights:
        module_weights = [dict(m) for m in DEFAULT_MODULE_WEIGHTS]

    pass_line_200 = _normalize_optional_float(src.get("passLine200") or src.get("passLine"))
    pass_line_xc = _normalize_optional_float(src.get("passLineXingce"))
    default_sl = _normalize_optional_float(src.get("defaultShenlunAssumed")) or 65.0

    def _clean_num(val: float | None) -> int | float | None:
        if val is None:
            return None
        return int(val) if float(val).is_integer() else val

    rule: dict[str, Any] = {
        "totalScale": _clean_num(total_scale),
        "convertedScale": _clean_num(converted_scale),
        "scaleDivisor": _clean_num(scale_divisor),
        "passLine200": _clean_num(pass_line_200),
        "passLineXingce": _clean_num(pass_line_xc),
        "passLineLabel": str(src.get("passLineLabel") or "公共科目合格线").strip(),
        "defaultShenlunAssumed": _clean_num(default_sl),
        "note": str(src.get("note") or "").strip(),
        "moduleWeights": module_weights,
    }
    for extra_k in ("passLineB200", "passLinePoliceMajor"):
        extra_v = _normalize_optional_float(src.get(extra_k))
        if extra_v is not None:
            rule[extra_k] = int(extra_v) if extra_v.is_integer() else extra_v
    return rule


def _normalize_positions(
    raw_positions: list[dict[str, Any]],
    province_id: str,
    city_order: list[str],
    default_year: int,
) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    city_rank = {c: i for i, c in enumerate(city_order)}

    for idx, raw in enumerate(raw_positions, start=1):
        if not isinstance(raw, dict):
            continue
        pid = str(raw.get("id") or f"{province_id}-pos-{idx:03d}").strip()
        if pid in seen_ids:
            pid = f"{pid}-{idx}"
        seen_ids.add(pid)

        city = str(raw.get("city") or "").strip()
        if not city:
            raise ValueError(f"岗位 {pid} 缺少 city")
        county = str(raw.get("county") or city).strip()
        dept = str(raw.get("department") or "").strip()
        job_title = str(raw.get("jobTitle") or "").strip()
        category = str(raw.get("category") or "省考通用").strip()
        if not dept or not job_title:
            raise ValueError(f"岗位 {pid} 缺少 department 或 jobTitle")

        recruit = max(1, _normalize_optional_int(raw.get("recruitCount")) or 1)
        entry_score = _normalize_optional_float(raw.get("entryScore"))
        if entry_score is None or entry_score <= 0:
            raise ValueError(f"岗位 {pid} 缺少有效 entryScore: {raw.get('entryScore')}")

        estimated = _normalize_bool(raw.get("entryScoreEstimated"), default=True)
        source = str(raw.get("source") or "").strip()
        if not source:
            raise ValueError(f"岗位 {pid} 缺少数据来源 source")
        if estimated and not any(k in source for k in ("估算", "参考", "推算")):
            source = f"{source}｜参考进面分按公开基线估算，非官方实测"

        applicants = _normalize_optional_int(raw.get("applicants"))
        comp_ratio = _normalize_optional_float(raw.get("competitionRatio"))
        if comp_ratio is None and applicants is not None and applicants > 0:
            comp_ratio = round(applicants / recruit, 1)

        major = clean_major(raw.get("major") or "不限")
        edu = str(raw.get("education") or "本科及以上").strip()
        fresh = _normalize_bool(raw.get("freshGradOnly"), default=False)
        pol = str(raw.get("politicalStatus") or "不限").strip()
        year = _normalize_optional_int(raw.get("year")) or default_year

        raw_tags = raw.get("tags") if isinstance(raw.get("tags"), list) else []
        tags: list[str] = []
        primary_tag = "估算参考分" if estimated else "官方实测分"
        tags.append(primary_tag)
        for t in raw_tags:
            ts = str(t or "").strip()
            if ts and ts not in tags:
                tags.append(ts)
        if major == "不限" and "不限专业" not in tags:
            tags.append("不限专业")
        if fresh and "限应届" not in tags:
            tags.append("限应届")

        record: dict[str, Any] = {
            "id": pid,
            "year": year,
            "city": city,
            "county": county,
            "department": dept,
            "jobTitle": job_title,
            "category": category,
            "recruitCount": recruit,
            "major": major,
            "education": edu,
            "freshGradOnly": fresh,
            "politicalStatus": pol,
            "entryScore": entry_score,
            "entryScoreEstimated": estimated,
            "applicants": applicants,
            "competitionRatio": comp_ratio,
            "source": source,
            "tags": tags,
        }
        if isinstance(raw.get("interviewRatio"), str) and raw["interviewRatio"].strip():
            record["interviewRatio"] = raw["interviewRatio"].strip()
        if isinstance(raw.get("officialDetail"), dict):
            record["officialDetail"] = dict(raw["officialDetail"])
        normalized.append(record)

    normalized.sort(
        key=lambda p: (
            0 if not p["entryScoreEstimated"] else 1,
            city_rank.get(p["city"], 999),
            -p["entryScore"],
            p["id"],
        )
    )
    return normalized


def _extract_city_meta(raw_city_meta: Any) -> dict[str, dict[str, Any]]:
    meta_map: dict[str, dict[str, Any]] = {}
    if isinstance(raw_city_meta, dict):
        for k, v in raw_city_meta.items():
            if isinstance(v, dict):
                meta_map[str(k).strip()] = dict(v)
    elif isinstance(raw_city_meta, list):
        for item in raw_city_meta:
            if isinstance(item, dict) and item.get("city"):
                meta_map[str(item["city"]).strip()] = dict(item)
    return meta_map


def _normalize_city_stats(
    seed: dict[str, Any],
    positions: list[dict[str, Any]],
    city_order: list[str],
) -> list[dict[str, Any]]:
    """优先使用基于岗位聚合的严格分位统计，同时继承种子中真实的全量职位表规模与数据口径说明。"""
    city_meta = _extract_city_meta(seed.get("cityStats"))
    for k, v in _extract_city_meta(seed.get("cityMeta") or seed.get("cityBaselines")).items():
        city_meta.setdefault(k, {}).update(v)
    computed = build_generic_city_stats(positions, city_order, city_meta)
    computed_by_city = {c["city"]: c for c in computed}

    # 若种子显式提供了补充 cityStats（且不在岗位统计中），补充并校直单调性
    raw_city_stats = seed.get("cityStats")
    if isinstance(raw_city_stats, list):
        for cs in raw_city_stats:
            if not isinstance(cs, dict):
                continue
            city = str(cs.get("city") or "").strip()
            if not city or city in computed_by_city:
                continue
            vals = [
                _normalize_optional_float(cs.get(k))
                for k in ("minEntryScore", "p25", "medianEntryScore", "p75", "maxEntryScore")
            ]
            if any(v is None or v <= 0 for v in vals):
                continue
            min_s, p25, med, p75, max_s = sorted(vals)  # type: ignore[type-var]
            avg_s = _normalize_optional_float(cs.get("avgEntryScore")) or med
            entry: dict[str, Any] = {
                "city": city,
                "avgEntryScore": avg_s,
                "medianEntryScore": med,
                "p25": p25,
                "p75": p75,
                "minEntryScore": min_s,
                "maxEntryScore": max_s,
                "positionCount": int(cs.get("positionCount") or 0),
                "totalTablePositions": int(cs.get("totalTablePositions") or cs.get("positionCount") or 0),
                "officialSampleCount": int(cs.get("officialSampleCount") or 0),
                "dataNote": str(cs.get("dataNote") or "基于公开地市参考基线整理（估算参考，非全量官方实测）").strip(),
            }
            comp = _normalize_optional_float(cs.get("avgCompetition"))
            if comp is not None and comp > 0:
                entry["avgCompetition"] = comp
            computed_by_city[city] = entry

    ordered: list[dict[str, Any]] = []
    seen: set[str] = set()
    for city in city_order:
        if city in computed_by_city and city not in seen:
            ordered.append(computed_by_city[city])
            seen.add(city)
    for city, item in computed_by_city.items():
        if city not in seen:
            ordered.append(item)
            seen.add(city)
    return ordered


def _is_usable_trends_seed(trends_data: dict[str, Any] | None) -> bool:
    """判断考频种子是否符合前端 ExamTrendsPanel 所需完整结构（严禁半成品/造假数据上架）。"""
    if not isinstance(trends_data, dict):
        return False
    if trends_data.get("readyForExamTrendsPanel") is False:
        return False
    if trends_data.get("hasPerQuestionAnnotation") is False:
        return False
    modules = trends_data.get("modules")
    ranges = trends_data.get("ranges")
    if not isinstance(modules, list) or len(modules) == 0 or not isinstance(ranges, dict):
        return False
    for mod in modules:
        if not isinstance(mod, dict) or not mod.get("id") or not isinstance(mod.get("byRange"), dict):
            return False
        if not any(rk in mod["byRange"] for rk in ("5y", "3y", "all")):
            return False
    return True


def build_province_from_seed(
    province_id: str,
    kaoqing_seed_path: Path,
    *,
    trends_seed_path: Path | None = None,
    register_in_index: bool = True,
) -> dict[str, Any]:
    """从种子 JSON 构建指定省份的考情（及可选考频）数据包，并注册进 provinces.json。"""
    pid = province_id.strip().lower()
    seed = load_strict_json(kaoqing_seed_path)

    known_meta = KNOWN_PROVINCE_SEEDS.get(pid, {})
    reg_hint = seed.get("provinceRegistryEntry") if isinstance(seed.get("provinceRegistryEntry"), dict) else {}
    province_name = str(
        seed.get("provinceName") or reg_hint.get("name") or known_meta.get("name") or pid
    ).strip()
    short_name = str(
        seed.get("shortName")
        or seed.get("provinceShortName")
        or reg_hint.get("shortName")
        or known_meta.get("shortName")
        or province_name.rstrip("省市")
    ).strip()
    exam_system = str(
        seed.get("examSystem") or reg_hint.get("examSystem") or f"全国多省联考（{short_name}卷）"
    ).strip()
    updated_at = str(seed.get("updatedAt") or date.today().isoformat()).strip()
    default_year = _normalize_optional_int(seed.get("year")) or 2026

    raw_cities = seed.get("cities") or reg_hint.get("cities") or []
    city_order = [str(c).strip() for c in raw_cities if str(c).strip()]
    raw_positions = seed.get("positions") or []
    if not isinstance(raw_positions, list) or len(raw_positions) == 0:
        raise ValueError(f"{kaoqing_seed_path} 缺少有效的 positions 数组")

    positions = _normalize_positions(raw_positions, pid, city_order, default_year)
    if not city_order:
        city_order = list(dict.fromkeys(p["city"] for p in positions))

    score_rule = _normalize_score_rule(seed.get("scoreRule") or reg_hint.get("scoreRule"))
    city_stats = _normalize_city_stats(seed, positions, city_order)

    # 动态适配分数桶（优先读取种子分数段定义，确保全部岗位落入合理分布桶）
    raw_buckets = seed.get("scoreBuckets") or seed.get("scoreDistribution")
    buckets: list[tuple[int, int, str]] | None = None
    if isinstance(raw_buckets, list) and raw_buckets:
        parsed_b = []
        for b in raw_buckets:
            if isinstance(b, dict) and "min" in b and "max" in b:
                lo, hi = int(b["min"]), int(b["max"])
                parsed_b.append((lo, hi, str(b.get("label") or f"{lo}-{hi}")))
        if parsed_b:
            buckets = parsed_b
    score_dist = build_score_distribution(positions, buckets or DEFAULT_SCORE_BUCKETS)

    official_cnt = sum(1 for p in positions if not p["entryScoreEstimated"])
    estimated_cnt = sum(1 for p in positions if p["entryScoreEstimated"])
    seed_meta = seed.get("meta") if isinstance(seed.get("meta"), dict) else {}

    honesty_note = str(seed_meta.get("honestyNote") or seed.get("honestyNote") or "").strip()
    if not honesty_note:
        honesty_note = (
            f"本库严格区分官方实测进面分（entryScoreEstimated=false，共{official_cnt}岗）"
            f"与公开参考估算线（entryScoreEstimated=true，共{estimated_cnt}岗），"
            f"不将估算参考分冒充官方实测数据。"
        )

    out_meta: dict[str, Any] = {
        "totalTablePositions": int(seed_meta.get("totalTablePositions") or len(positions)),
        "includedPositions": len(positions),
        "officialScoredCount": official_cnt,
        "estimatedCount": estimated_cnt,
        "honestyNote": honesty_note,
    }
    for extra_mk in (
        "totalTableRecruits",
        "officialRawMatchedPositions",
        "officialAvgXingce",
        "officialAvgShenlun",
    ):
        if seed_meta.get(extra_mk) is not None:
            out_meta[extra_mk] = seed_meta[extra_mk]
    if isinstance(seed_meta.get("sources"), list):
        out_meta["sources"] = seed_meta["sources"]
    elif isinstance(seed.get("sources"), list):
        out_meta["sources"] = seed["sources"]

    kaoqing_payload: dict[str, Any] = {
        "provinceId": pid,
        "provinceName": province_name,
        "provinceShortName": short_name,
        "updatedAt": updated_at,
        "meta": out_meta,
        "scoreRule": score_rule,
        "cityStats": city_stats,
        "scoreDistribution": score_dist,
        "positions": positions,
    }

    out_dir = DATA_DIR / "provinces" / pid
    kaoqing_out = out_dir / "kaoqing.json"
    kq_kb = write_json(kaoqing_out, kaoqing_payload, compact=True)
    kaoqing_rel = f"data/provinces/{pid}/kaoqing.json"

    # 可选构建考频数据包（仅在种子存在且通过结构门禁时产出，绝不编造）
    has_trends = False
    trends_rel: str | None = None
    if trends_seed_path and trends_seed_path.exists():
        trends_seed = load_strict_json(trends_seed_path)
        if _is_usable_trends_seed(trends_seed):
            trends_out = out_dir / "exam_trends.json"
            trends_payload = dict(trends_seed)
            trends_payload.setdefault("version", "1.0")
            trends_payload.setdefault("provinceId", pid)
            trends_payload.setdefault("provinceName", province_name)
            write_json(trends_out, trends_payload, compact=True)
            has_trends = True
            trends_rel = f"data/provinces/{pid}/exam_trends.json"

    # 校验是否具备本省内置试卷 / 专项题库（无则如实标 false）
    papers_index_path = out_dir / "papers" / "index.json"
    banks_index_path = out_dir / "banks" / "index.json"
    has_papers = papers_index_path.exists()
    has_banks = banks_index_path.exists()

    cities_for_registry = [cs["city"] for cs in city_stats] or city_order
    default_city = str(seed.get("defaultCity") or reg_hint.get("defaultCity") or "").strip()
    if not default_city or default_city not in cities_for_registry:
        non_prov = [c for c in cities_for_registry if c != "省直"]
        default_city = non_prov[0] if non_prov else (cities_for_registry[0] if cities_for_registry else "")

    province_entry = {
        "id": pid,
        "name": province_name,
        "shortName": short_name,
        "examSystem": exam_system,
        "defaultCity": default_city,
        "cities": cities_for_registry,
        "scoreRule": score_rule,
        "capabilities": {
            "hasKaoqing": True,
            "hasTrends": has_trends,
            "hasPapers": has_papers,
            "hasBanks": has_banks,
        },
        "dataPaths": {
            "kaoqing": kaoqing_rel,
            "trends": trends_rel,
            "papersIndex": f"data/provinces/{pid}/papers/index.json" if has_papers else None,
            "banksIndex": f"data/provinces/{pid}/banks/index.json" if has_banks else None,
        },
    }

    if register_in_index:
        upsert_province_entry(province_entry, updated_at=updated_at)

    print(
        f"[build_province_kaoqing] OK ({pid}): positions={len(positions)} "
        f"(official={official_cnt}, estimated={estimated_cnt}), "
        f"cities={len(city_stats)}, trends={has_trends}, size={kq_kb:.1f}KB"
    )
    return province_entry


def build_known_provinces(target_province: str = "all") -> list[dict[str, Any]]:
    """构建所有（或指定）已配置且种子文件已就绪的扩展省份。"""
    built: list[dict[str, Any]] = []
    targets = list(KNOWN_PROVINCE_SEEDS.keys()) if target_province == "all" else [target_province.strip().lower()]

    for pid in targets:
        cfg = KNOWN_PROVINCE_SEEDS.get(pid)
        if not cfg:
            continue
        seed_dir: Path = cfg["seedDir"]
        kq_seed = seed_dir / cfg["kaoqingSeed"]
        if not kq_seed.exists():
            print(f"[build_province_kaoqing] SKIP ({pid}): 种子文件尚未就绪 ({kq_seed})")
            continue
        tr_seed = seed_dir / cfg["trendsSeed"] if cfg.get("trendsSeed") else None
        built.append(build_province_from_seed(pid, kq_seed, trends_seed_path=tr_seed))

    return built


def main() -> None:
    parser = argparse.ArgumentParser(description="构建多省考情数据包并注册至 provinces.json")
    parser.add_argument("--province", default="all", help="省份 ID（如 liaoning）或 all")
    parser.add_argument("--seed", default="", help="显式指定考情种子 JSON 路径")
    parser.add_argument("--trends-seed", default="", help="显式指定考频种子 JSON 路径（可选）")
    args = parser.parse_args()

    if args.seed:
        if args.province == "all":
            raise SystemExit("使用 --seed 时必须通过 --province 指定明确省份 ID")
        build_province_from_seed(
            args.province,
            Path(args.seed),
            trends_seed_path=Path(args.trends_seed) if args.trends_seed else None,
        )
    else:
        build_known_provinces(args.province)


if __name__ == "__main__":
    main()
