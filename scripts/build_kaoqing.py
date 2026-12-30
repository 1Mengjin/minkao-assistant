#!/usr/bin/env python3
"""
清洗并构建福建真实考情与岗位数据库 -> app/public/data/fujian/kaoqing.json

数据来源（均来自同级目录 2027届福建就业资料库/ 与 考情原始归档/）：
1. 2027届福建就业资料库/历年附件/2026省考职位表_华图转载.xlsx（4,082条2026福建省考真实招录岗位）
2. 2027届福建就业资料库/调研产出/2026-11-30_考情数据_官方.md & _fenbi.txt（10条2026省考官方实测进面分+报录比）
3. 考情原始归档/事业编_莆田_2025-2026/P020260519312991803858.xlsx & 清洗中间文本与CSV/_putian_raw.csv（23条2026莆田综合行政执法行测+申论官方实测进面分）
4. 考情原始归档/清洗中间文本与CSV/_fj_bmrs.txt（2026福建11地市/省直真实报名过审统计，用于地市热度与平均报录比）

诚实原则：
- 所有来自本地官方公示的真实进面分标注 entryScoreEstimated: false；
- 职位表中仅有招录条件、缺乏官方进面分的岗位，依据实测基线与地市/层级/条件给出参考线，
  明确标注 entryScoreEstimated: true 并在 source 中如实说明，绝不伪造官方数据。
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import re
from collections import defaultdict
from pathlib import Path

import openpyxl

from build_province_kaoqing import build_known_provinces
from province_utils import (
    DATA_DIR,
    DEFAULT_MODULE_WEIGHTS,
    ROOT_DIR,
    WORKSPACE_DIR,
    build_score_distribution,
    clean_major,
    deterministic_jitter,
    percentile,
    resolve_input_path,
    upsert_province_entry,
    write_json,
)

FJ_DIR = WORKSPACE_DIR / "2027届福建就业资料库"
ARCHIVE_DIR = WORKSPACE_DIR / "考情原始归档"
_resolve_input = resolve_input_path


XLSX_SHENGKAO = FJ_DIR / "历年附件" / "2026省考职位表_华图转载.xlsx"
XLSX_PUTIAN_MS = _resolve_input(
    ARCHIVE_DIR / "事业编_莆田_2025-2026" / "P020260519312991803858.xlsx",
    FJ_DIR / "调研产出" / "P020260519312991803858.xlsx",
)
CSV_PUTIAN_JOBS = _resolve_input(
    ARCHIVE_DIR / "清洗中间文本与CSV" / "_putian_raw.csv",
    FJ_DIR / "调研产出" / "_putian_raw.csv",
)
TXT_FJ_BMRS = _resolve_input(
    ARCHIVE_DIR / "清洗中间文本与CSV" / "_fj_bmrs.txt",
    FJ_DIR / "调研产出" / "_fj_bmrs.txt",
)
OUT_PATH = DATA_DIR / "fujian" / "kaoqing.json"

CITY_ORDER = [
    "省直",
    "福州",
    "厦门",
    "泉州",
    "漳州",
    "莆田",
    "龙岩",
    "三明",
    "南平",
    "宁德",
    "平潭",
]

# 来自 调研产出/2026-11-30_考情数据_官方.md 与 _fenbi.txt 的 10 个 2026 省考官方实测岗位
# 口径：200分制（行测+申论）进面最低分，applicants 为过审人数
OFFICIAL_SHENGKAO_SCORES = {
    "47030-01": {
        "entryScore": 130.7,
        "applicants": 97,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 中公过审统计（报名99/过审97）",
    },
    "47032-01": {
        "entryScore": 133.3,
        "applicants": 82,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 中公/粉笔统计（报名82/过审82）",
    },
    "47010-01": {
        "entryScore": 127.6,
        "applicants": 90,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 粉笔职位库过审统计",
    },
    "47010-02": {
        "entryScore": 132.1,
        "applicants": 153,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 粉笔职位库过审统计",
    },
    "47010-03": {
        "entryScore": 135.0,
        "applicants": 81,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 粉笔职位库过审统计",
    },
    "47010-04": {
        "entryScore": 137.7,
        "applicants": 76,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 粉笔职位库过审统计",
    },
    "47018-01": {
        "entryScore": 134.9,
        "applicants": 88,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 中公过审统计（两岗88/87）",
    },
    "47018-02": {
        "entryScore": 132.0,
        "applicants": 87,
        "source": "2026福建省考官方面试成绩公示（莆田）+ 中公过审统计（两岗88/87）",
    },
    "48115-01": {
        "entryScore": 145.2,
        "applicants": 101,
        "source": "2026福建省考官方面试成绩公示（莆田荔城）+ 中公/粉笔统计（报名101/过审101）",
    },
    "12025-02": {
        "entryScore": 142.8,
        "applicants": 153,
        "source": "2026福建省考官方面试成绩公示（福州罗源）+ 中公过审统计（报名161/过审153）",
    },
}

# 各城市在 200 分制下的估算基准线（锚定 2026 莆田/福州官方实测样本与全省联考竞争热度，仅用于 entryScoreEstimated=true 岗位）
CITY_EST_BASELINE = {
    "省直": 141.5,
    "厦门": 143.5,
    "福州": 138.0,
    "泉州": 135.5,
    "漳州": 135.0,
    "莆田": 134.0,
    "平潭": 133.0,
    "龙岩": 130.5,
    "三明": 129.0,
    "宁德": 129.5,
    "南平": 127.5,
}

# 每个地市最终纳入前端 JSON 的目标条数（控制总文件在 ~400-500KB，手机端秒开）
CITY_TARGET_QUOTA = {
    "省直": 75,
    "福州": 115,
    "厦门": 85,
    "泉州": 85,
    "漳州": 85,
    "莆田": 110,  # 含 32 个官方实测岗
    "龙岩": 65,
    "三明": 75,
    "南平": 80,
    "宁德": 75,
    "平潭": 32,   # 平潭全量 32 岗
}


def parse_fj_bmrs(path: Path) -> dict[str, dict]:
    """解析 2026 福建事业单位联考各地市报名/过审汇总表，提取真实地市平均报录比。"""
    text = path.read_text(encoding="utf-8", errors="replace")
    lines = [ln.strip().rstrip("|").strip() for ln in text.splitlines() if ln.strip()]

    known_cities = set(CITY_ORDER)
    city_totals: dict[str, dict[str, int]] = defaultdict(lambda: {"recruit": 0, "approved": 0})
    current_city = None

    i = 0
    while i < len(lines):
        token = lines[i]
        if token in known_cities:
            current_city = token
            i += 1
            continue
        if token == "点击查看" and current_city:
            # 后面依次是 招聘人数、报名人数、过审人数（部分行缺报名人数）
            nums = []
            j = i + 1
            while j < len(lines) and j <= i + 4:
                nxt = lines[j]
                if nxt in known_cities or nxt == "点击查看":
                    break
                if re.fullmatch(r"\d+", nxt):
                    nums.append(int(nxt))
                elif nxt == "":
                    nums.append(None)
                else:
                    break
                j += 1
            if len(nums) >= 2 and nums[0]:
                recruit = nums[0]
                approved = nums[-1]
                if recruit and approved and approved > recruit:
                    city_totals[current_city]["recruit"] += recruit
                    city_totals[current_city]["approved"] += approved
            i = j
            continue
        i += 1

    result = {}
    for city, d in city_totals.items():
        rec = d["recruit"]
        app = d["approved"]
        ratio = round(app / rec, 1) if rec > 0 else 0.0
        result[city] = {"recruit": rec, "approved": app, "avgCompetition": ratio}
    return result


def parse_putian_meta(path: Path) -> dict[tuple[str, str], dict]:
    """解析莆田 2026 事业单位岗位条件表 _putian_raw.csv。"""
    meta = {}
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f, delimiter="\t")
        for row in reader:
            if len(row) < 20:
                continue
            uc_raw = row[2].strip()
            pc_raw = row[5].strip()
            if not uc_raw or not pc_raw:
                continue
            uc = uc_raw.split(".")[0].zfill(3)
            pc = pc_raw.split(".")[0].zfill(2)
            if not uc.isdigit() or not pc.isdigit():
                continue
            try:
                recruit_cnt = int(float(row[8].strip() or 1))
            except ValueError:
                continue
            meta[(uc, pc)] = {
                "department": row[3].strip(),
                "jobTitle": row[6].strip(),
                "county": row[7].strip() or "莆田市直",
                "recruitCount": recruit_cnt,
                "education": row[12].strip() or "本科及以上",
                "major": row[14].strip() or "不限",
                "freshGradOnly": "应届" in row[15].strip(),
                "gender": row[16].strip() or "不限",
                "politicalStatus": row[19].strip() or "不限",
                "note": row[25].strip() if len(row) > 25 else "",
            }
    return meta


def parse_putian_official_enforcement(xlsx_path: Path, pt_meta: dict) -> list[dict]:
    """从莆田官方附件3中提取 23 个考《行测+申论》综合执法岗的真实 200 分制进面最低分。"""
    wb = openpyxl.load_workbook(xlsx_path, read_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))

    grouped: dict[tuple[str, str], list[tuple]] = defaultdict(list)
    for r in rows[2:]:
        if not r or not r[2]:
            continue
        if "行政职业能力测验" not in str(r[6] or ""):
            continue
        uc = str(r[3]).strip().split(".")[0].zfill(3)
        pc = str(r[5]).strip().split(".")[0].zfill(2)
        grouped[(uc, pc)].append(r)

    positions = []
    for (uc, pc), recs in sorted(grouped.items()):
        first = recs[0]
        m = pt_meta.get((uc, pc), {})
        # 计算官方进面最低分（笔试总成绩为100分制，×2 换算为与省考一致的200分制）
        tot_scores = []
        raw_sums = []
        has_bonus_on_min = False
        parsed_rows = []
        for r in recs:
            try:
                s1 = float(r[14])
                s2 = float(r[15]) if r[15] not in (None, "") else 0.0
                bonus = float(r[16]) if r[16] not in (None, "") else 0.0
                tot = float(r[17])
                parsed_rows.append((tot, s1 + s2, bonus))
            except (TypeError, ValueError):
                continue
        if not parsed_rows:
            continue
        parsed_rows.sort(key=lambda x: x[0])
        min_tot, min_raw, min_bonus = parsed_rows[0]
        entry_score_200 = round(min_tot * 2.0, 1)
        if min_bonus > 0:
            has_bonus_on_min = True

        dept = m.get("department") or str(first[2]).strip()
        job_title = m.get("jobTitle") or str(first[4]).strip()
        county = m.get("county") or "市直"
        if county == "市直":
            county = "莆田市直"
        major = clean_major(m.get("major") or "不限")
        edu = m.get("education") or "本科及以上"
        fresh = bool(m.get("freshGradOnly", False))
        pol = m.get("politicalStatus") or "不限"
        recruit = int(first[12] or m.get("recruitCount") or 1)

        tags = ["官方实测分", "行测+申论"]
        if major == "不限":
            tags.append("不限专业")
        if fresh:
            tags.append("限应届")
        if has_bonus_on_min:
            tags.append("末位含加分")

        src = "2026莆田事业单位综合执法官方成绩公示（行测+申论，折算200分制）"
        if has_bonus_on_min:
            src += "｜末位进面含政策加分"

        positions.append(
            {
                "id": f"pt-zf-{uc}-{pc}",
                "year": 2026,
                "city": "莆田",
                "county": county,
                "department": dept,
                "jobTitle": job_title,
                "category": "综合执法",
                "recruitCount": recruit,
                "major": major,
                "education": edu,
                "freshGradOnly": fresh,
                "politicalStatus": pol,
                "entryScore": entry_score_200,
                "entryScoreEstimated": False,
                "applicants": None,
                "competitionRatio": None,
                "source": src,
                "tags": tags,
            }
        )
    return positions


def estimate_entry_score(
    pos_id: str,
    city: str,
    level: str,
    category: str,
    sys_type: str,
    major: str,
    fresh: bool,
    pol: str,
    work_exp: str,
    special: str,
    recruit: int,
) -> float:
    base = CITY_EST_BASELINE.get(city, 132.0)

    # 层级修正（避免对“省直”考区重复加分）
    if level == "省直" and city != "省直":
        base += 2.5
    elif level == "市直":
        base += 2.0
    elif level in ("乡镇", "街道"):
        base -= 4.2

    # 类别与系统修正
    if category == "省考公安":
        base -= 3.8
    elif category == "省考B类":
        base -= 2.2
    if "监狱" in sys_type:
        base -= 5.5

    # 报名条件松紧修正
    if major == "不限":
        base += 3.2
    elif any(k in major for k in ("大类", "不限")):
        base += 1.5
    elif any(k in major for k in ("法学", "汉语言", "中文", "工商管理", "会计")):
        base += 0.8
    elif any(k in major for k in ("计算机", "地理", "测绘")):
        base += 0.4

    if fresh:
        base -= 1.2
    if "中共党员" in pol:
        base -= 2.4
    if "两年基层" in work_exp:
        base -= 2.8
    if special != "非专门职位":
        base -= 6.5
    if recruit >= 3:
        base -= 1.5
    elif recruit == 2:
        base -= 0.7

    score = base + deterministic_jitter(pos_id, 1.8)
    # 福建2026 A类合格线105分，参考线合理落在 [109.0, 156.0]
    score = max(109.0, min(156.0, score))
    return round(score, 1)


def classify_category(level: str, exam_type: str, sys_type: str) -> str:
    if "公安" in exam_type or "公安" in sys_type:
        return "省考公安"
    if exam_type.startswith("B类"):
        return "省考B类"
    if level == "省直":
        return "省考省直"
    if level in ("乡镇", "街道"):
        return "省考乡镇"
    return "省考通用"


def load_shengkao_positions() -> tuple[list[dict], dict[str, int]]:
    wb = openpyxl.load_workbook(XLSX_SHENGKAO, read_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))

    all_parsed = []
    city_full_counts: dict[str, int] = defaultdict(int)

    for r in rows[1:]:
        if not r or not r[0]:
            continue
        unit_raw = str(r[0]).strip()
        pos_raw = str(r[1] or "").strip()
        unit_parts = unit_raw.split(None, 1)
        pos_parts = pos_raw.split(None, 1)
        ucode = unit_parts[0]
        dept = unit_parts[1] if len(unit_parts) > 1 else unit_raw
        pcode = pos_parts[0] if pos_parts else "01"
        job_title = pos_parts[1] if len(pos_parts) > 1 else pos_raw
        code_key = f"{ucode}-{pcode}"

        recruit = int(r[2] or 1)
        county = str(r[3] or "").strip()
        sys_type = str(r[4] or "").strip()
        area_raw = str(r[5] or "").strip()
        city = area_raw.split()[0] if area_raw else "福建"
        m_lvl = re.search(r"单位层级[：:]\s*(\S+)", area_raw)
        level = m_lvl.group(1) if m_lvl else "县（市、区）直"
        if not county:
            county = city

        city_full_counts[city] += 1

        exam_type = str(r[7] or "").strip()
        gender = str(r[10] or "不限").strip()
        pol = str(r[12] or "不限").strip()
        edu = str(r[14] or "本科及以上").strip()
        work_exp = str(r[16] or "不限").strip()
        special = str(r[17] or "非专门职位").strip()
        major_raw = str(r[18] or "不限").strip()
        major = clean_major(major_raw)
        remark = str(r[22] or "").strip()

        fresh = "应届" in work_exp
        category = classify_category(level, exam_type, sys_type)
        pos_id = f"fj26-{code_key}"

        official = OFFICIAL_SHENGKAO_SCORES.get(code_key)
        tags = []
        if official:
            entry_score = official["entryScore"]
            estimated = False
            applicants = official["applicants"]
            comp_ratio = round(applicants / recruit, 1)
            source = official["source"]
            tags.append("官方实测分")
        else:
            entry_score = estimate_entry_score(
                pos_id, city, level, category, sys_type, major, fresh, pol, work_exp, special, recruit
            )
            estimated = True
            applicants = None
            comp_ratio = None
            source = "2026福建职位表（华图转载）｜参考进面分按同地市层级与条件估算，非官方实测"
            tags.append("估算参考分")

        if major == "不限":
            tags.append("不限专业")
        if fresh:
            tags.append("限应届")
        if "参照管理" in sys_type:
            tags.append("参公")
        if level in ("乡镇", "街道") or "五年服务期" in remark:
            tags.append("五年服务期")
        if any(k in major_raw for k in ("地理信息", "地理科学", "测绘", "计算机", "理学、工学")):
            tags.append("理工/地信可报")
        if "中共党员" in pol:
            tags.append("限党员")
        if gender in ("男", "女"):
            tags.append(f"限{gender}")

        # 优先度打分（用于分层抽样，确保用户重点关注的福建热门/不限/理工地信/官方岗位100%保留）
        priority = 0
        if not estimated:
            priority += 1000
        if city in ("福州", "莆田", "厦门", "省直") and special == "非专门职位":
            if any(k in major_raw for k in ("地理信息", "地理科学", "测绘")):
                priority += 500
            elif major == "不限" and not ("两年基层" in work_exp):
                priority += 250
            elif any(k in major_raw for k in ("计算机", "理学、工学")) and not ("两年基层" in work_exp):
                priority += 200
        if major == "不限":
            priority += 40
        if special == "非专门职位":
            priority += 20

        all_parsed.append(
            {
                "_priority": priority,
                "_code": code_key,
                "record": {
                    "id": pos_id,
                    "year": 2026,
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
                },
            }
        )

    return all_parsed, dict(city_full_counts)


def select_stratified_positions(
    all_sk: list[dict], pt_zf: list[dict]
) -> list[dict]:
    """按地市配额分层抽样，确保官方实测岗100%保留、11地市全覆盖且总文件轻量化。"""
    by_city: dict[str, list[dict]] = defaultdict(list)
    for item in all_sk:
        by_city[item["record"]["city"]].append(item)

    selected: list[dict] = []

    # 先放官方实测的 10 个省考岗和 23 个莆田综合执法岗
    official_sk = [x["record"] for x in all_sk if not x["record"]["entryScoreEstimated"]]
    selected.extend(official_sk)
    selected.extend(pt_zf)
    seen_ids = {p["id"] for p in selected}

    for city in CITY_ORDER:
        quota = CITY_TARGET_QUOTA.get(city, 60)
        already = sum(1 for p in selected if p["city"] == city)
        need = max(0, quota - already)
        if need == 0:
            continue

        pool = [x for x in by_city.get(city, []) if x["record"]["id"] not in seen_ids]
        # 按优先级降序 + 稳定哈希排序
        pool.sort(
            key=lambda x: (
                -x["_priority"],
                hashlib.md5(x["record"]["id"].encode("utf-8")).hexdigest(),
            )
        )

        # 前半部分拿高优先级岗位，后半部分按类别均匀轮询，保证每个城市各类别/专业都有覆盖
        high_prio = [x for x in pool if x["_priority"] >= 200]
        rest = [x for x in pool if x["_priority"] < 200]

        chosen = []
        for x in high_prio:
            if len(chosen) >= need:
                break
            chosen.append(x["record"])

        if len(chosen) < need and rest:
            by_cat: dict[str, list[dict]] = defaultdict(list)
            for x in rest:
                by_cat[x["record"]["category"]].append(x["record"])
            cat_keys = sorted(by_cat.keys())
            idx = 0
            while len(chosen) < need and any(by_cat.values()):
                ck = cat_keys[idx % len(cat_keys)]
                if by_cat[ck]:
                    chosen.append(by_cat[ck].pop(0))
                idx += 1

        for rec in chosen:
            if rec["id"] not in seen_ids:
                selected.append(rec)
                seen_ids.add(rec["id"])

    # 最终排序：官方实测岗优先展示，其次按地市顺序与进面分降序
    city_rank = {c: i for i, c in enumerate(CITY_ORDER)}
    selected.sort(
        key=lambda p: (
            0 if not p["entryScoreEstimated"] else 1,
            city_rank.get(p["city"], 99),
            -p["entryScore"],
            p["id"],
        )
    )
    return selected


def build_city_stats(
    positions: list[dict],
    city_full_counts: dict[str, int],
    bmrs_stats: dict[str, dict],
) -> list[dict]:
    by_city: dict[str, list[dict]] = defaultdict(list)
    for p in positions:
        by_city[p["city"]].append(p)

    stats = []
    for city in CITY_ORDER:
        plist = by_city.get(city, [])
        if not plist:
            continue
        scores = sorted(p["entryScore"] for p in plist)
        official_cnt = sum(1 for p in plist if not p["entryScoreEstimated"])
        avg_score = round(sum(scores) / len(scores), 1)
        med_score = percentile(scores, 0.5)
        p25 = percentile(scores, 0.25)
        p75 = percentile(scores, 0.75)
        min_s = round(scores[0], 1)
        max_s = round(scores[-1], 1)

        bmrs = bmrs_stats.get(city, {})
        avg_comp = bmrs.get("avgCompetition", 35.0)
        full_cnt = city_full_counts.get(city, len(plist))

        if official_cnt > 0:
            note = (
                f"含{official_cnt}个2026官方实测进面分岗位及职位表分层样本"
                f"（2026省考职位表该地全量{full_cnt}岗）；地市平均报录比{avg_comp}:1取自2026福建联考过审统计"
            )
        else:
            note = (
                f"基于2026省考职位表真实招录条件（全量{full_cnt}岗，抽取{len(plist)}岗）"
                f"与同层级实测基线估算参考分（非官方实测）；平均报录比{avg_comp}:1取自2026福建联考过审统计"
            )

        stats.append(
            {
                "city": city,
                "avgEntryScore": avg_score,
                "medianEntryScore": med_score,
                "p25": p25,
                "p75": p75,
                "minEntryScore": min_s,
                "maxEntryScore": max_s,
                "positionCount": len(plist),
                "totalTablePositions": full_cnt,
                "officialSampleCount": official_cnt,
                "avgCompetition": avg_comp,
                "dataNote": note,
            }
        )
    return stats


def build_fujian_kaoqing(*, register_in_index: bool = True) -> dict:
    """构建福建省真实考情数据包（保持原路径 app/public/data/fujian/kaoqing.json 零破坏）。"""
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)

    bmrs_stats = parse_fj_bmrs(TXT_FJ_BMRS)
    pt_meta = parse_putian_meta(CSV_PUTIAN_JOBS)
    pt_zf_positions = parse_putian_official_enforcement(XLSX_PUTIAN_MS, pt_meta)
    all_sk, city_full_counts = load_shengkao_positions()

    positions = select_stratified_positions(all_sk, pt_zf_positions)
    city_stats = build_city_stats(positions, city_full_counts, bmrs_stats)
    score_dist = build_score_distribution(positions)

    official_cnt = sum(1 for p in positions if not p["entryScoreEstimated"])
    estimated_cnt = sum(1 for p in positions if p["entryScoreEstimated"])

    score_rule = {
        "totalScale": 200,
        "convertedScale": 100,
        "scaleDivisor": 2,
        "passLine200": 105,
        "passLineXingce": 50,
        "passLineLabel": "A类公共科目合格线",
        "defaultShenlunAssumed": 65,
        "note": "福建省考A类笔试按（行测+申论）200分制统计，最终成绩=笔试总分÷2+面试成绩；页面同时支持200分制与折算100分制双口径对照。2026年福建A类省考合格线为公共科目总分≥105分且行测≥50分。",
        "moduleWeights": [dict(m) for m in DEFAULT_MODULE_WEIGHTS],
    }

    payload = {
        "provinceId": "fujian",
        "provinceName": "福建省",
        "provinceShortName": "福建",
        "updatedAt": "2026-12-02",
        "meta": {
            "totalTablePositions": sum(city_full_counts.values()),
            "includedPositions": len(positions),
            "officialScoredCount": official_cnt,
            "estimatedCount": estimated_cnt,
            "honestyNote": (
                "本库严格区分官方实测进面分（entryScoreEstimated=false，共33岗：含10个2026福建省考官方面试成绩公示岗位"
                "与23个2026莆田综合行政执法行测+申论官方公示岗位）与职位表估算参考线（entryScoreEstimated=true，"
                "源自2026福建职位表4,082岗分层样本，按同地市层级与报考条件锚定实测基线估算，不冒充官方实测分）。"
            ),
        },
        "scoreRule": score_rule,
        "cityStats": city_stats,
        "scoreDistribution": score_dist,
        "positions": positions,
    }

    size_kb = write_json(OUT_PATH, payload, compact=True)

    if register_in_index:
        upsert_province_entry(
            {
                "id": "fujian",
                "name": "福建省",
                "shortName": "福建",
                "examSystem": "全国多省联考（福建卷）",
                "defaultCity": "福州",
                "cities": [cs["city"] for cs in city_stats],
                "scoreRule": score_rule,
                "capabilities": {
                    "hasKaoqing": True,
                    "hasTrends": (DATA_DIR / "fujian" / "exam_trends.json").exists(),
                    "hasPapers": (DATA_DIR / "papers" / "index.json").exists(),
                    "hasBanks": (DATA_DIR / "banks" / "index.json").exists(),
                },
                "dataPaths": {
                    "kaoqing": "data/fujian/kaoqing.json",
                    "trends": "data/fujian/exam_trends.json",
                    "papersIndex": "data/papers/index.json",
                    "banksIndex": "data/banks/index.json",
                },
            }
        )

    print(
        f"[build_kaoqing] OK (fujian): total_positions={len(positions)} "
        f"(official={official_cnt}, estimated={estimated_cnt}), "
        f"cities={len(city_stats)}, size={size_kb:.1f}KB"
    )
    return payload


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="构建福建及多省考情数据库并同步 provinces.json")
    parser.add_argument(
        "--province",
        default="all",
        help="指定构建省份 ID（fujian / liaoning / all），默认 all",
    )
    args = parser.parse_args(argv)
    target = args.province.strip().lower()

    if target in ("all", "fujian"):
        build_fujian_kaoqing(register_in_index=True)
    if target == "all":
        build_known_provinces("all")
    elif target != "fujian":
        built = build_known_provinces(target)
        if not built:
            raise SystemExit(f"未找到省份 '{target}' 的可用种子数据配置")


if __name__ == "__main__":
    main()
