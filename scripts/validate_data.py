#!/usr/bin/env python3
"""
全面校验生成的 JSON 数据包合法性、完整性、图片资产存在性与口径诚实性：
- app/public/data/provinces.json (多省数据注册表与能力/路径一致性)
- app/public/data/papers/index.json (50套试卷：25行测 + 25申论，2008–2026)
- app/public/data/papers/fj-*.json (全部50套试卷 + 所有本地配图存在性)
- app/public/data/banks/index.json & sec1.json..sec6.json (跨年份行测专项题库)
- 所有已注册省份的考情数据包与命题考频包（含 fujian 与 provinces/<id>/...）
"""

from __future__ import annotations

import base64
import math
import re
from pathlib import Path

from province_utils import DATA_DIR, PROVINCES_INDEX_PATH, PUBLIC_DIR, ROOT_DIR, load_strict_json

PROVINCE_ID_RE = re.compile(r"^[a-z][a-z0-9_-]{1,31}$")
CAPABILITY_PATH_PAIRS = (
    ("hasKaoqing", "kaoqing"),
    ("hasTrends", "trends"),
    ("hasPapers", "papersIndex"),
    ("hasBanks", "banksIndex"),
)

CANONICAL_SEC_IDS = {"sec1", "sec2", "sec3", "sec4", "sec5", "sec6"}
EXPECTED_TREND_MODULES = ["sec1", "sec2", "sec3", "sec4", "sec5", "sec6", "shenlun"]
EXPECTED_TREND_RANGES = ("5y", "3y", "all")
SEC6_MATERIAL_TAGS = {"综合资料", "文字资料", "统计表", "统计图", "图表资料", "表格资料"}
ASSET_REF_RE = re.compile(r"\./data/papers/assets/[^\s\"'<>)]+")
MD_ESCAPE_RE = re.compile(r"\\([~*_\-])")

# 解析末尾结论答案提取正则（按出现顺序取最后一次命中作为该题解析结论）
ANALYSIS_CONCLUSION_RE = re.compile(
    r"(?:"
    r"故正确(?:答案|选项)(?:为|是)?\s*([A-D](?:\s*和\s*[A-D]|[A-D])?)"
    r"|本题(?:正确)?答案(?:为|是)?\s*([A-D](?:\s*和\s*[A-D]|[A-D])?)"
    r"|正确答案为\s*([A-D](?:\s*和\s*[A-D]|[A-D])?)"
    r"|故答案(?:为|是)\s*([A-D](?:\s*和\s*[A-D]|[A-D])?)"
    r"|故(?:本题)?选(?:择)?\s*([A-D])"
    r"|(?:因此|所以)(?:本题)?(?:答案(?:为|是)|正确选项(?:为|是)|选(?:择)?)\s*([A-D])"
    r"|只有\s*([A-D])\s*项符合"
    r")(?![A-Za-z])"
)

# 仅限人工核实的历史真题原题瑕疵/双解析特例（2026 年严禁入白名单，必须 120/120 严格一致）
ANSWER_ANALYSIS_WHITELIST: dict[tuple[str, int], str] = {
    ("fj-2025-xingce", 76): "含解析一(D)与解析二(A)双解析，末句评论解析二导致正则末次命中A，主参考答案D",
    ("fj-2012-xingce-lk915", 120): "原题选项不严谨，粉笔备注称C、D均无法推出（结论为C和D），参考答案标D",
    ("fj-2018-xingce-xuandiaosheng", 100): "原题四个选项均错误，粉笔备注称无正确答案，参考答案标A",
    ("fj-2023-xingce", 115): "原题争议，粉笔解析结论为AD，参考答案标A",
}


def extract_analysis_conclusion(analysis: str) -> str | None:
    if not analysis:
        return None
    matches = list(ANALYSIS_CONCLUSION_RE.finditer(analysis))
    if not matches:
        return None
    last = matches[-1]
    raw = next((g for g in last.groups() if g), "")
    return re.sub(r"\s*和\s*", "", raw).upper() if raw else None


def verify_asset_path(rel_url: str, ctx: str, verified_assets: set[Path]) -> None:
    assert rel_url.startswith("./data/papers/assets/"), f"{ctx} 资产路径前缀非法: {rel_url}"
    fs_path = (PUBLIC_DIR / rel_url[2:]).resolve()
    assert fs_path.exists() and fs_path.is_file(), f"{ctx} 引用的图片不存在: {fs_path}"
    assert fs_path.stat().st_size > 0, f"{ctx} 引用的图片为空文件: {fs_path}"
    verified_assets.add(fs_path)


def check_html_asset_refs(html_str: str, ctx: str, verified_assets: set[Path]) -> int:
    assert "<script" not in html_str.lower(), f"{ctx} 含非法 <script> 标签"
    refs = ASSET_REF_RE.findall(html_str)
    for ref in refs:
        verify_asset_path(ref, ctx, verified_assets)
    return len(refs)


def validate_index() -> dict:
    p = DATA_DIR / "papers" / "index.json"
    data = load_strict_json(p)
    assert data.get("version") == "1.0", "index.json version 应为 1.0"
    papers = data.get("papers", [])
    assert len(papers) == 50, f"期望 50 套内置试卷，实际 {len(papers)}"

    req_fields = [
        "id",
        "title",
        "shortTitle",
        "subject",
        "province",
        "year",
        "examType",
        "questionCount",
        "durationMinutes",
        "totalScore",
        "file",
        "tags",
        "sourceNote",
    ]
    seen_ids: set[str] = set()
    xc_cnt = 0
    sl_cnt = 0
    prev_sort_key = None

    for item in papers:
        for k in req_fields:
            assert k in item and item[k] not in (None, ""), f"index.json {item.get('id')} 缺少字段 {k}"
        pid = item["id"]
        assert pid not in seen_ids, f"index.json 存在重复 ID: {pid}"
        seen_ids.add(pid)
        assert item["subject"] in ("xingce", "shenlun"), f"未知科目: {item['subject']}"
        if item["subject"] == "xingce":
            xc_cnt += 1
        else:
            sl_cnt += 1
        target = PUBLIC_DIR / item["file"]
        assert target.exists(), f"index.json 引用的文件不存在: {target}"

        sort_key = (-int(item["year"]), 0 if item["subject"] == "xingce" else 1)
        if prev_sort_key is not None:
            assert sort_key >= prev_sort_key, f"index.json 排序错误: {pid} ({sort_key}) 出现在 {prev_sort_key} 之后"
        prev_sort_key = sort_key

    assert xc_cnt == 25 and sl_cnt == 25, f"期望行测25+申论25，实际行测{xc_cnt}+申论{sl_cnt}"
    assert "fj-2026-xingce" in seen_ids and "fj-2026-shenlun" in seen_ids, "缺少精校 2026 试卷 ID"
    print(f"[validate] papers/index.json PASS (50 papers: {xc_cnt} xingce + {sl_cnt} shenlun)")
    return data


def validate_xingce_paper(meta: dict, verified_assets: set[Path]) -> int:
    p = PUBLIC_DIR / meta["file"]
    data = load_strict_json(p)
    pid = data["id"]
    assert pid == meta["id"]
    assert data["subject"] == "xingce"
    assert data["durationMinutes"] == 120
    assert data["totalScore"] == 100

    sections = data["sections"]
    assert len(sections) in (5, 6), f"{pid} 期望 5 或 6 个模块，实际 {len(sections)}"
    sec_ids = [s["id"] for s in sections]
    assert len(set(sec_ids)) == len(sec_ids), f"{pid} 模块 ID 重复"
    assert set(sec_ids).issubset(CANONICAL_SEC_IDS), f"{pid} 含非标准模块 ID: {sec_ids}"
    rec_min_sum = sum(s["recommendedMinutes"] for s in sections)
    assert rec_min_sum == 120, f"{pid} 推荐用时总和应为 120，实际 {rec_min_sum}"
    weight_total = sum((s["end"] - s["start"] + 1) * s["weight"] for s in sections)
    assert abs(weight_total - 100.0) < 0.1, f"{pid} 模块加权满分应接近 100，实际 {weight_total}"

    materials = data["materials"]
    assert len(materials) >= 3, f"{pid} 资料分析材料数过少: {len(materials)}"
    mat_by_id = {}
    for m in materials:
        assert m["id"] and m["title"] and m["html"].strip(), f"{pid} 材料字段不完整"
        assert m["start"] <= m["end"], f"{pid} 材料 {m['id']} 区间非法"
        assert "![" not in m["html"], f"{pid} 材料 {m['id']} 残留 Markdown 图片语法"
        check_html_asset_refs(m["html"], f"{pid}/{m['id']}", verified_assets)
        mat_by_id[m["id"]] = m

    questions = data["questions"]
    assert len(questions) == meta["questionCount"], f"{pid} 题量与 index 不一致"

    with_img_count = 0
    missing_analysis_ids: list[int] = []
    answer_conflicts: list[str] = []

    for idx, q in enumerate(questions, start=1):
        assert q["id"] == idx, f"{pid} 题号不连续: 期望 {idx}，实际 {q['id']}"
        assert q["sectionId"] in sec_ids, f"{pid} Q{idx} 无效 sectionId"
        assert isinstance(q["stem"], str) and q["stem"].strip(), f"{pid} Q{idx} 题干为空"
        assert "![" not in q["stem"] and "<ins>" not in q["stem"], f"{pid} Q{idx} 题干残留原始标签"
        assert not MD_ESCAPE_RE.search(q["stem"]), f"{pid} Q{idx} 题干残留 Markdown 转义符"
        assert isinstance(q.get("subType"), str) and q["subType"].strip(), f"{pid} Q{idx} 缺少 subType"

        opts = q["options"]
        opt_has_img = False
        for opt_k in ("A", "B", "C", "D"):
            assert opt_k in opts and isinstance(opts[opt_k], str) and opts[opt_k].strip(), (
                f"{pid} Q{idx} 缺少选项 {opt_k}"
            )
            assert "![" not in opts[opt_k] and "<ins>" not in opts[opt_k], f"{pid} Q{idx} 选项 {opt_k} 残留原始标签"
            assert not MD_ESCAPE_RE.search(opts[opt_k]), f"{pid} Q{idx} 选项 {opt_k} 残留 Markdown 转义符"
            if "<img " in opts[opt_k]:
                opt_has_img = True
                assert q.get("isHtmlOpts") is True, f"{pid} Q{idx} 选项含图但 isHtmlOpts!=True"
                check_html_asset_refs(opts[opt_k], f"{pid} Q{idx} opt {opt_k}", verified_assets)

        assert q["answer"] in ("A", "B", "C", "D"), f"{pid} Q{idx} 答案无效: {q['answer']}"

        # 资料分析材料关联强校验
        if q["sectionId"] == "sec6":
            mid = q.get("materialId")
            assert mid in mat_by_id, f"{pid} Q{idx} 资料分析题缺少有效 materialId: {mid}"
            m_obj = mat_by_id[mid]
            assert m_obj["start"] <= idx <= m_obj["end"], f"{pid} Q{idx} 不在材料 {mid} 区间内"
        else:
            assert q.get("materialId") is None, f"{pid} Q{idx} 非资料分析题不应绑定 materialId"

        # 题干配图校验
        imgs = q.get("imgs", [])
        assert isinstance(imgs, list), f"{pid} Q{idx} imgs 应为数组"
        if q.get("img"):
            if q["img"].startswith("data:image/png;base64,"):
                raw = base64.b64decode(q["img"].split(",", 1)[1])
                assert raw[:8] == b"\x89PNG\r\n\x1a\n", f"{pid} Q{idx} PNG 解码校验失败"
            else:
                verify_asset_path(q["img"], f"{pid} Q{idx} img", verified_assets)
            assert len(imgs) >= 1 and imgs[0] == q["img"], f"{pid} Q{idx} imgs 与 img 不一致"
        for im in imgs:
            if not im.startswith("data:image/"):
                verify_asset_path(im, f"{pid} Q{idx} imgs[]", verified_assets)

        if q.get("img") or imgs or opt_has_img:
            with_img_count += 1

        # 解析配图校验
        ana_imgs = q.get("analysisImgs", [])
        assert isinstance(ana_imgs, list), f"{pid} Q{idx} analysisImgs 应为数组"
        for im in ana_imgs:
            verify_asset_path(im, f"{pid} Q{idx} analysisImgs[]", verified_assets)

        analysis_text = (q.get("analysis") or "").strip()
        if not analysis_text:
            missing_analysis_ids.append(idx)
        else:
            assert not MD_ESCAPE_RE.search(analysis_text), f"{pid} Q{idx} 解析残留 Markdown 转义符"
            # 永久性答案 vs 解析结论一致性校验
            conclusion = extract_analysis_conclusion(analysis_text)
            if conclusion is not None and conclusion != q["answer"]:
                if (pid, idx) not in ANSWER_ANALYSIS_WHITELIST:
                    answer_conflicts.append(
                        f"{pid} Q{idx}: answer={q['answer']} != analysis_conclusion={conclusion}"
                    )

        if q.get("disputed"):
            assert isinstance(q["altAnswers"], list) and len(q["altAnswers"]) >= 1
            for alt in q["altAnswers"]:
                assert alt in ("A", "B", "C", "D") and alt != q["answer"]
            assert analysis_text

    assert not answer_conflicts, f"{pid} 存在答案与解析结论冲突: {answer_conflicts}"

    if pid == "fj-2026-xingce":
        assert len(questions) == 120, f"fj-2026-xingce 期望 120 题，实际 {len(questions)}"
        assert len(sections) == 6, f"fj-2026-xingce 期望 6 模块，实际 {len(sections)}"
        assert with_img_count == 9, f"fj-2026-xingce 期望 9 道带图题（含选项图），实际 {with_img_count}"
        assert not missing_analysis_ids, f"fj-2026-xingce 缺失解析题号: {missing_analysis_ids}"
        assert not any(p == pid for p, _ in ANSWER_ANALYSIS_WHITELIST), "2026 年严禁进入白名单"
        mat2_html = mat_by_id["mat2"]["html"]
        assert '<figure class="material-figure">' in mat2_html, "fj-2026-xingce mat2 缺少原高清表格图"
        assert "<table" not in mat2_html, "fj-2026-xingce mat2 残留冗余 HTML 表格"

    return len(questions)


def validate_shenlun_paper(meta: dict, verified_assets: set[Path]) -> int:
    p = PUBLIC_DIR / meta["file"]
    data = load_strict_json(p)
    pid = data["id"]
    assert pid == meta["id"]
    assert data["subject"] == "shenlun"
    assert data["durationMinutes"] == 150
    assert data["totalScore"] == 100

    materials = data["materials"]
    assert len(materials) >= 3, f"{pid} 材料数量过少: {len(materials)}"
    for m in materials:
        assert m["id"] and m["title"]
        assert isinstance(m["paragraphs"], list) and len(m["paragraphs"]) >= 1
        for para in m["paragraphs"]:
            assert "<ins>" not in para and "![" not in para, f"{pid} 材料段落残留原始标签"

    tasks = data["tasks"]
    assert len(tasks) in (3, 4), f"{pid} 期望 3 或 4 道大题，实际 {len(tasks)}"
    assert len(tasks) == meta["questionCount"], f"{pid} 大题数与 index 不一致"
    score_sum = sum(t["score"] for t in tasks)
    assert score_sum == 100, f"{pid} 大题分值总和应为 100，实际 {score_sum}"

    for idx, t in enumerate(tasks, start=1):
        assert t["id"] == idx, f"{pid} 大题 id 不连续"
        assert t["label"] and t["title"] and t["prompt"].strip()
        assert isinstance(t.get("requirements"), list)
        assert isinstance(t.get("rubric"), list)
        assert isinstance(t.get("referenceAnswer"), str) and t["referenceAnswer"].strip(), (
            f"{pid} T{idx} 缺少 referenceAnswer"
        )
        for im in t.get("analysisImgs", []):
            verify_asset_path(im, f"{pid} T{idx} analysisImgs[]", verified_assets)

    if pid == "fj-2026-shenlun":
        expected_scores = [15, 20, 25, 40]
        assert len(tasks) == 4
        for t, exp_score in zip(tasks, expected_scores):
            assert t["score"] == exp_score
            rubric = t["rubric"]
            assert len(rubric) >= 5, f"fj-2026-shenlun T{t['id']} 采分点过少"
            rsum = round(sum(float(r["score"]) for r in rubric), 4)
            assert abs(rsum - exp_score) < 1e-6
            for r in rubric:
                assert r["id"] and r["point"].strip()
                assert isinstance(r["keywords"], list) and len(r["keywords"]) >= 3
                assert r["score"] > 0

    return len(tasks)


def validate_banks(expected_total_xc: int, verified_assets: set[Path]) -> None:
    idx_path = DATA_DIR / "banks" / "index.json"
    bidx = load_strict_json(idx_path)
    assert bidx.get("version") == "1.0", "banks/index.json version 应为 1.0"
    modules = bidx.get("modules", [])
    assert len(modules) == 6, f"期望 6 个题库模块，实际 {len(modules)}"

    seen_uids: set[str] = set()
    total_q = 0
    sec6_mat_cnt = 0

    for mod in modules:
        sid = mod["id"]
        assert sid in CANONICAL_SEC_IDS
        bank_path = PUBLIC_DIR / mod["file"]
        assert bank_path.exists(), f"题库文件不存在: {bank_path}"
        bank = load_strict_json(bank_path)

        assert bank["id"] == sid and bank["name"] == mod["name"]
        qs = bank["questions"]
        mats = bank["materials"]
        assert len(qs) == mod["totalQuestions"] == bank["totalQuestions"]
        assert len(mats) == mod["materialGroupCount"]
        assert isinstance(bank["subTypes"], list) and len(bank["subTypes"]) >= 1
        assert sum(st["count"] for st in bank["subTypes"]) == len(qs)

        total_q += len(qs)

        for q in qs:
            uid = q["uid"]
            assert uid == f"{q['sourcePaperId']}__q{q['sourceQid']}", f"uid 格式异常: {uid}"
            assert uid not in seen_uids, f"题库存在重复 uid: {uid}"
            seen_uids.add(uid)
            assert q["sectionId"] == sid
            assert q["answer"] in ("A", "B", "C", "D")
            assert q["subType"].strip()

            if sid == "sec6":
                mid = q.get("materialId")
                assert mid and mid.startswith(f"{q['sourcePaperId']}__"), f"{uid} sec6 materialId 未加前缀: {mid}"
                assert mid in mats, f"{uid} materialId {mid} 不在 sec6.materials 中"
            else:
                assert q.get("materialId") is None

            if q.get("img") and not q["img"].startswith("data:image/"):
                verify_asset_path(q["img"], f"bank/{sid}/{uid} img", verified_assets)
            for im in q.get("imgs", []):
                if not im.startswith("data:image/"):
                    verify_asset_path(im, f"bank/{sid}/{uid} imgs[]", verified_assets)
            for im in q.get("analysisImgs", []):
                verify_asset_path(im, f"bank/{sid}/{uid} analysisImgs[]", verified_assets)

        if sid == "sec6":
            sec6_mat_cnt = len(mats)
            for mid, mobj in mats.items():
                assert mobj["id"] == mid and mobj["html"].strip()
                check_html_asset_refs(mobj["html"], f"bank/sec6/{mid}", verified_assets)

    assert total_q == bidx["totalQuestions"] == expected_total_xc, (
        f"题库总题数 {total_q} != index {bidx['totalQuestions']} != 试卷总计 {expected_total_xc}"
    )
    print(
        f"[validate] banks/ PASS (6 modules, {total_q} unique questions, "
        f"sec6={sec6_mat_cnt} material groups, 0 broken refs)"
    )


def validate_provinces_index() -> dict:
    assert PROVINCES_INDEX_PATH.exists(), f"缺少多省注册索引文件: {PROVINCES_INDEX_PATH}"
    data = load_strict_json(PROVINCES_INDEX_PATH)
    assert data.get("version") == "1.0", "provinces.json version 应为 1.0"
    provinces = data.get("provinces")
    assert isinstance(provinces, list) and len(provinces) >= 1, "provinces.json 至少需注册 1 个省份"

    seen_ids: set[str] = set()
    for item in provinces:
        assert isinstance(item, dict), "provinces 条目必须为对象"
        pid = item.get("id")
        assert isinstance(pid, str) and PROVINCE_ID_RE.match(pid), f"无效省份 id: {pid}"
        assert pid not in seen_ids, f"provinces.json 存在重复省份 id: {pid}"
        seen_ids.add(pid)

        for sf in ("name", "shortName", "examSystem"):
            assert isinstance(item.get(sf), str) and item[sf].strip(), f"省份 {pid} 缺少 {sf}"

        cities = item.get("cities")
        assert isinstance(cities, list) and len(cities) >= 1, f"省份 {pid} 缺少 cities"
        assert all(isinstance(c, str) and c.strip() for c in cities), f"省份 {pid} cities 含空项"

        sr = item.get("scoreRule")
        assert isinstance(sr, dict), f"省份 {pid} 缺少 scoreRule"
        weights = sr.get("moduleWeights")
        assert isinstance(weights, list) and len(weights) >= 1, f"省份 {pid} 缺少 scoreRule.moduleWeights"
        for mw in weights:
            assert isinstance(mw, dict) and mw.get("id") and mw.get("name"), f"省份 {pid} moduleWeights 项缺失 id/name"
            wval = mw.get("weight") or mw.get("gainPerQ")
            assert isinstance(wval, (int, float)) and not math.isnan(wval) and wval > 0, (
                f"省份 {pid} 模块 {mw.get('id')} 权重无效: {wval}"
            )

        caps = item.get("capabilities")
        paths = item.get("dataPaths")
        assert isinstance(caps, dict) and isinstance(paths, dict), f"省份 {pid} 缺少 capabilities/dataPaths"
        for cap_k, path_k in CAPABILITY_PATH_PAIRS:
            assert isinstance(caps.get(cap_k), bool), f"省份 {pid} capabilities.{cap_k} 必须为布尔值"
            rel_path = paths.get(path_k)
            if caps[cap_k]:
                assert isinstance(rel_path, str) and rel_path.strip(), (
                    f"省份 {pid} 声明 {cap_k}=true 但缺少 dataPaths.{path_k}"
                )
                target = PUBLIC_DIR / rel_path
                assert target.exists() and target.is_file(), f"省份 {pid} 数据文件不存在: {target}"
            else:
                assert rel_path in (None, ""), (
                    f"省份 {pid} 声明 {cap_k}=false 但 dataPaths.{path_k} 非空: {rel_path}"
                )

        has_pack_content = bool(caps.get("hasPapers") or caps.get("hasBanks"))
        manifest_rel = paths.get("packManifest")
        pack_meta = item.get("packMeta")
        if has_pack_content:
            assert isinstance(manifest_rel, str) and manifest_rel.strip(), (
                f"省份 {pid} 具备题库能力但缺少 dataPaths.packManifest"
            )
            assert (PUBLIC_DIR / manifest_rel).exists(), f"省份 {pid} 清单文件不存在: {manifest_rel}"
            assert isinstance(pack_meta, dict), f"省份 {pid} 具备题库能力但缺少 packMeta"
            for mk in ("version", "totalFiles", "totalBytes", "paperCount", "assetCount"):
                assert mk in pack_meta and pack_meta[mk] is not None, f"省份 {pid} packMeta 缺少 {mk}"
        else:
            assert manifest_rel in (None, ""), f"省份 {pid} 无内置题库但 packManifest 非空: {manifest_rel}"
            assert pack_meta is None, f"省份 {pid} 无内置题库但 packMeta 非空"

    default_id = data.get("defaultProvinceId")
    assert default_id in seen_ids, f"defaultProvinceId '{default_id}' 未注册在 provinces 中"
    assert "fujian" in seen_ids, "provinces.json 必须保留默认省份 fujian"

    print(
        f"[validate] provinces.json PASS ({len(provinces)} provinces: {', '.join(p['id'] for p in provinces)}, "
        f"default={default_id})"
    )
    return data


def validate_province_kaoqing(province_entry: dict) -> dict:
    pid = province_entry["id"]
    rel_path = province_entry["dataPaths"]["kaoqing"]
    p = PUBLIC_DIR / rel_path
    assert p.exists(), f"缺少省份考情文件: {p}"
    size_kb = p.stat().st_size / 1024
    assert size_kb <= 800, f"{rel_path} 超过 800KB 限制: {size_kb:.1f}KB"

    data = load_strict_json(p)
    assert isinstance(data.get("updatedAt"), str) and data["updatedAt"].strip(), f"{pid} 考情缺少 updatedAt"
    weights = data.get("scoreRule", {}).get("moduleWeights")
    assert isinstance(weights, list) and len(weights) >= 1, f"{pid} 考情缺少 scoreRule.moduleWeights"

    city_stats = data.get("cityStats")
    assert isinstance(city_stats, list) and len(city_stats) >= 1, f"{pid} 考情缺少 cityStats"
    cities_in_stats: set[str] = set()
    for cs in city_stats:
        assert isinstance(cs.get("city"), str) and cs["city"].strip(), f"{pid} cityStats 中存在空地市"
        assert cs["city"] not in cities_in_stats, f"{pid} cityStats 存在重复地市: {cs['city']}"
        cities_in_stats.add(cs["city"])
        for nf in (
            "avgEntryScore",
            "medianEntryScore",
            "p25",
            "p75",
            "minEntryScore",
            "maxEntryScore",
        ):
            v = cs[nf]
            assert isinstance(v, (int, float)) and not math.isnan(v) and v > 0, (
                f"{pid}/{cs['city']}.{nf} 异常: {v}"
            )
        assert isinstance(cs.get("positionCount"), int) and cs["positionCount"] >= 0, (
            f"{pid}/{cs['city']}.positionCount 异常"
        )
        if "avgCompetition" in cs and cs["avgCompetition"] is not None:
            comp = cs["avgCompetition"]
            assert isinstance(comp, (int, float)) and not math.isnan(comp) and comp > 0, (
                f"{pid}/{cs['city']}.avgCompetition 异常: {comp}"
            )
        assert (
            cs["minEntryScore"]
            <= cs["p25"]
            <= cs["medianEntryScore"]
            <= cs["p75"]
            <= cs["maxEntryScore"]
        ), f"{pid}/{cs['city']} 分位数单调性异常"
        assert isinstance(cs.get("dataNote"), str) and cs["dataNote"].strip(), f"{pid}/{cs['city']} 缺少 dataNote"

    positions = data.get("positions")
    assert isinstance(positions, list) and len(positions) >= 1, f"{pid} 岗位数量为空"
    dist = data.get("scoreDistribution")
    assert isinstance(dist, list) and len(dist) >= 1, f"{pid} 缺少 scoreDistribution"
    dist_sum = sum(b["count"] for b in dist)
    assert dist_sum == len(positions), f"{pid} 分布桶总数 {dist_sum} != 岗位总数 {len(positions)}"

    seen_ids: set[str] = set()
    official_cnt = 0
    estimated_cnt = 0
    for pos in positions:
        pos_id = pos["id"]
        assert pos_id and pos_id not in seen_ids, f"{pid} 重复或空岗位 id: {pos_id}"
        seen_ids.add(pos_id)
        for sf in (
            "city",
            "county",
            "department",
            "jobTitle",
            "category",
            "major",
            "education",
            "politicalStatus",
            "source",
        ):
            assert isinstance(pos.get(sf), str) and pos[sf].strip(), f"{pid}/{pos_id} 字段 {sf} 为空"
        assert pos["city"] in cities_in_stats, f"{pid}/{pos_id} 地市不在 cityStats 中: {pos['city']}"
        assert isinstance(pos["recruitCount"], int) and pos["recruitCount"] >= 1
        assert isinstance(pos["freshGradOnly"], bool)
        assert isinstance(pos["entryScore"], (int, float)) and not math.isnan(pos["entryScore"])
        assert 50 <= pos["entryScore"] <= 200, f"{pid}/{pos_id} entryScore 超界: {pos['entryScore']}"
        assert isinstance(pos["entryScoreEstimated"], bool)
        if pos["entryScoreEstimated"]:
            estimated_cnt += 1
            assert any(k in pos["source"] for k in ("估算", "参考", "推算")), (
                f"{pid}/{pos_id} 为估算岗但 source 未明确说明估算/参考口径: {pos['source']}"
            )
        else:
            official_cnt += 1
            assert any(k in pos["source"] for k in ("官方", "公示", "实测", "人社", "人事考试", "组织部", "招考")), (
                f"{pid}/{pos_id} 为实测岗但 source 未标明官方来源: {pos['source']}"
            )

    meta = data.get("meta") or {}
    if "includedPositions" in meta:
        assert meta["includedPositions"] == len(positions), f"{pid} meta.includedPositions 与 positions 长度不符"
    if "officialScoredCount" in meta:
        assert meta["officialScoredCount"] == official_cnt, f"{pid} meta.officialScoredCount 不符"
    if "estimatedCount" in meta:
        assert meta["estimatedCount"] == estimated_cnt, f"{pid} meta.estimatedCount 不符"

    # 福建历史基线强不变量（零回归保护）
    if pid == "fujian":
        assert len(weights) == 6, f"fujian 期望 6 个模块权重，实际 {len(weights)}"
        assert len(city_stats) == 11, f"期望覆盖福建11个考区，实际 {len(city_stats)}"
        assert len(positions) >= 300, f"福建岗位数量过少: {len(positions)}"
        assert official_cnt == 33, f"福建期望 33 个官方实测岗，实际 {official_cnt}"
        assert estimated_cnt > 0, "福建缺少职位表估算样本"

    print(
        f"[validate] {rel_path} PASS ({len(positions)}岗: "
        f"官方实测{official_cnt} + 估算参考{estimated_cnt}, "
        f"{len(city_stats)}考区, {size_kb:.1f}KB <= 800KB)"
    )
    return data


def validate_generic_trends(province_entry: dict) -> dict:
    pid = province_entry["id"]
    rel_path = province_entry["dataPaths"]["trends"]
    p = PUBLIC_DIR / rel_path
    assert p.exists(), f"缺少考频文件: {p}"
    size_kb = p.stat().st_size / 1024
    data = load_strict_json(p)

    assert data.get("version") == "1.0", f"{rel_path} version 应为 1.0"
    assert isinstance(data.get("meta"), dict) and data["meta"].get("honestyNote"), f"{rel_path} 缺少 meta.honestyNote"
    ranges = data.get("ranges")
    assert isinstance(ranges, dict) and len(ranges) >= 1, f"{rel_path} 缺少 ranges"
    modules = data.get("modules")
    assert isinstance(modules, list) and len(modules) >= 1, f"{rel_path} 缺少 modules"

    for mod in modules:
        mid = mod.get("id")
        assert mid and mod.get("name"), f"{rel_path} 模块缺少 id/name"
        assert mod.get("subject") in ("xingce", "shenlun"), f"{rel_path}/{mid} subject 非法"
        by_range = mod.get("byRange")
        assert isinstance(by_range, dict) and len(by_range) >= 1, f"{rel_path}/{mid} 缺少 byRange"
        for rk, r in by_range.items():
            summary = r.get("summary", "")
            assert isinstance(summary, str) and summary.strip(), f"{rel_path}/{mid}.{rk} 缺少 summary"
            assert "预测必考" not in summary, f"{rel_path}/{mid}.{rk} summary 含违规表述"
            for field in ("subTypes", "knowledgePoints"):
                items = r.get(field, [])
                assert isinstance(items, list), f"{rel_path}/{mid}.{rk}.{field} 必须为数组"
                prev_cnt = None
                for item in items:
                    assert isinstance(item.get("name"), str) and item["name"].strip()
                    if prev_cnt is not None:
                        assert item["count"] <= prev_cnt, f"{rel_path}/{mid}.{rk}.{field} 未按 count 降序"
                    prev_cnt = item["count"]

    print(f"[validate] {rel_path} PASS ({len(modules)} modules, {size_kb:.1f}KB)")
    return data


def validate_kaoqing() -> dict:
    """兼容旧入口调用：校验福建考情数据包。"""
    return validate_province_kaoqing({"id": "fujian", "dataPaths": {"kaoqing": "data/fujian/kaoqing.json"}})


def validate_exam_trends() -> dict:
    p = DATA_DIR / "fujian" / "exam_trends.json"
    assert p.exists(), f"缺少命题考频文件: {p}"
    size_kb = p.stat().st_size / 1024
    data = load_strict_json(p)

    assert data.get("version") == "1.0", "exam_trends.json version 应为 1.0"
    assert isinstance(data.get("generatedAt"), str) and data["generatedAt"].strip(), "缺少 generatedAt"

    meta = data.get("meta", {})
    for mk in (
        "xingcePaperCount",
        "shenlunPaperCount",
        "xingceQuestionCount",
        "xingceAnnotatedCount",
        "shenlunTaskCount",
        "shenlunAnnotatedCount",
        "yearRange",
        "honestyNote",
    ):
        assert mk in meta and meta[mk] not in (None, ""), f"exam_trends.meta 缺少字段 {mk}"
    assert meta["yearRange"] == [2008, 2026], f"yearRange 异常: {meta['yearRange']}"

    ranges = data.get("ranges", {})
    for rk in EXPECTED_TREND_RANGES:
        assert rk in ranges, f"exam_trends.ranges 缺少 {rk}"
        for rf in ("label", "minYear", "maxYear"):
            assert rf in ranges[rk], f"ranges.{rk} 缺少 {rf}"

    modules = data.get("modules", [])
    mod_ids = [m.get("id") for m in modules]
    assert mod_ids == EXPECTED_TREND_MODULES, f"modules 顺序或数量异常: {mod_ids}"

    xc_5y_total = 0
    xc_5y_annotated = 0

    for mod in modules:
        mid = mod["id"]
        expected_subj = "shenlun" if mid == "shenlun" else "xingce"
        assert mod.get("subject") == expected_subj, f"{mid} subject 异常: {mod.get('subject')}"
        assert isinstance(mod.get("name"), str) and mod["name"].strip(), f"{mid} name 为空"

        by_range = mod.get("byRange", {})
        assert set(EXPECTED_TREND_RANGES).issubset(by_range.keys()), f"{mid} 缺少时间窗口"

        for rk in EXPECTED_TREND_RANGES:
            r = by_range[rk]
            years = r["years"]
            assert years == sorted(years) and len(set(years)) == len(years), f"{mid}.{rk} years 非严格升序"
            assert r["yearCount"] == len(years), f"{mid}.{rk} yearCount != len(years)"
            summary = r["summary"]
            assert isinstance(summary, str) and 0 < len(summary) <= 55, (
                f"{mid}.{rk} summary 长度异常({len(summary)}): {summary}"
            )
            assert "预测必考" not in summary, f"{mid}.{rk} summary 含违规表述: {summary}"

            if mid == "sec1":
                assert r["yearCount"] == 2 and years == [2025, 2026], (
                    f"sec1.{rk} 期望仅 2025-2026 两年，实际 {years}"
                )

            if mid != "shenlun" and rk == "5y":
                xc_5y_total += r["totalQuestions"]
                xc_5y_annotated += r["annotatedQuestions"]

            if mid == "shenlun":
                assert r["knowledgePoints"] == [], f"shenlun.{rk} knowledgePoints 应为空数组"

            for field, exp_filter_type in (("subTypes", "subType"), ("knowledgePoints", "knowledgePoint")):
                items = r[field]
                prev_cnt = None
                for item in items:
                    assert item["name"].strip(), f"{mid}.{rk}.{field} 含空名称"
                    assert item["filterType"] == exp_filter_type, f"{mid}.{rk}.{field} filterType 异常"
                    assert item["filterValue"] == item["name"], f"{mid}.{rk}.{field} filterValue 不一致"
                    if prev_cnt is not None:
                        assert item["count"] <= prev_cnt, f"{mid}.{rk}.{field} 未按 count 降序"
                    prev_cnt = item["count"]

                    by_year = item["byYear"]
                    assert [b["year"] for b in by_year] == years, f"{mid}.{rk}.{item['name']} byYear 年份不完整"
                    assert sum(b["count"] for b in by_year) == item["count"], (
                        f"{mid}.{rk}.{item['name']} byYear 求和 != count"
                    )
                    hits = sum(1 for b in by_year if b["count"] > 0)
                    assert item["yearHits"] == hits and item["yearHits"] <= item["totalYears"], (
                        f"{mid}.{rk}.{item['name']} yearHits 异常"
                    )
                    assert item["totalYears"] == r["yearCount"], (
                        f"{mid}.{rk}.{item['name']} totalYears != yearCount"
                    )
                    if mid == "sec1":
                        assert item["totalYears"] == 2, f"sec1.{rk}.{item['name']} totalYears 应为 2"

                    if exp_filter_type == "knowledgePoint":
                        assert "parentSubType" in item and isinstance(item["parentSubType"], str), (
                            f"{mid}.{rk}.{item['name']} 缺少 parentSubType"
                        )
                        if mid == "sec6":
                            assert item["name"] not in SEC6_MATERIAL_TAGS, (
                                f"sec6.{rk} 残留材料形态噪声标签: {item['name']}"
                            )

    assert xc_5y_total == 600, f"5y 行测总题量期望 600，实际 {xc_5y_total}"
    assert xc_5y_annotated == 600, f"5y 行测标注率期望 100%(600)，实际 {xc_5y_annotated}"

    print(
        f"[validate] fujian/exam_trends.json PASS (7 modules x 3 ranges, "
        f"5y_xc={xc_5y_total}q 100% annotated, sec1=2y, sec6 denoised, {size_kb:.1f}KB)"
    )
    return data


def validate_pack_manifest(province_entry: dict) -> dict:
    pid = province_entry["id"]
    rel_path = province_entry["dataPaths"]["packManifest"]
    p = PUBLIC_DIR / rel_path
    assert p.exists(), f"缺少题库包清单: {p}"
    data = load_strict_json(p)

    assert data.get("schemaVersion") == "1.0", f"{rel_path} schemaVersion 应为 1.0"
    assert data.get("provinceId") == pid, f"{rel_path} provinceId 不匹配: {data.get('provinceId')}"
    assert isinstance(data.get("version"), str) and data["version"].strip(), f"{rel_path} 缺少 version"
    assert isinstance(data.get("generatedAt"), str) and data["generatedAt"].strip(), f"{rel_path} 缺少 generatedAt"

    json_files = data.get("jsonFiles")
    asset_files = data.get("assetFiles")
    assert isinstance(json_files, list) and len(json_files) >= 1, f"{rel_path} jsonFiles 不能为空"
    assert isinstance(asset_files, list), f"{rel_path} assetFiles 必须为数组"

    seen_paths: set[str] = set()
    computed_bytes = 0
    for bucket_name, entries in (("jsonFiles", json_files), ("assetFiles", asset_files)):
        for entry in entries:
            ep = entry.get("path")
            sz = entry.get("size")
            assert isinstance(ep, str) and ep.startswith("data/"), f"{rel_path} {bucket_name} 非法路径: {ep}"
            assert ep not in seen_paths, f"{rel_path} 存在重复文件路径: {ep}"
            seen_paths.add(ep)
            fs_path = PUBLIC_DIR / ep
            assert fs_path.exists() and fs_path.is_file(), f"{rel_path} 引用的文件不存在: {fs_path}"
            actual_sz = fs_path.stat().st_size
            assert sz == actual_sz, f"{rel_path} 文件体积不匹配 {ep}: manifest={sz}, actual={actual_sz}"
            computed_bytes += actual_sz

    total_files = len(json_files) + len(asset_files)
    assert data.get("totalFiles") == total_files, f"{rel_path} totalFiles 不匹配"
    assert data.get("totalBytes") == computed_bytes, f"{rel_path} totalBytes 不匹配"

    pm = province_entry.get("packMeta") or {}
    assert pm.get("version") == data["version"], f"{pid} provinces.json packMeta.version 与清单不一致"
    assert pm.get("totalFiles") == total_files, f"{pid} provinces.json packMeta.totalFiles 与清单不一致"
    assert pm.get("totalBytes") == computed_bytes, f"{pid} provinces.json packMeta.totalBytes 与清单不一致"
    assert pm.get("assetCount") == len(asset_files), f"{pid} provinces.json packMeta.assetCount 与清单不一致"

    print(
        f"[validate] {rel_path} PASS (v={data['version']}, json={len(json_files)}, "
        f"assets={len(asset_files)}, total={computed_bytes / (1024 * 1024):.2f}MB)"
    )
    return data


def main() -> None:
    provinces_index = validate_provinces_index()
    index_data = validate_index()
    verified_assets: set[Path] = set()
    total_xc_q = 0
    total_sl_t = 0

    for meta in index_data["papers"]:
        if meta["subject"] == "xingce":
            total_xc_q += validate_xingce_paper(meta, verified_assets)
        else:
            total_sl_t += validate_shenlun_paper(meta, verified_assets)

    print(
        f"[validate] papers/*.json PASS (25 xingce={total_xc_q}q, 25 shenlun={total_sl_t} tasks, "
        f"answer-analysis consistent w/ {len(ANSWER_ANALYSIS_WHITELIST)} historical whitelist, "
        f"{len(verified_assets)} local asset images verified)"
    )

    validate_banks(total_xc_q, verified_assets)

    for prov in provinces_index["provinces"]:
        caps = prov["capabilities"]
        if caps.get("hasKaoqing"):
            validate_province_kaoqing(prov)
        if caps.get("hasTrends"):
            if prov["id"] == "fujian":
                validate_exam_trends()
            else:
                validate_generic_trends(prov)
        if caps.get("hasPapers") or caps.get("hasBanks"):
            validate_pack_manifest(prov)

    print("[validate] ALL CHECKS PASSED!")


if __name__ == "__main__":
    main()
