#!/usr/bin/env python3
"""
全面校验生成的 JSON 数据包合法性、完整性、图片资产存在性与口径诚实性：
- app/public/data/papers/index.json (50套试卷：25行测 + 25申论，2008–2026)
- app/public/data/papers/fj-*.json (全部50套试卷 + 所有本地配图存在性)
- app/public/data/banks/index.json & sec1.json..sec6.json (跨年份行测专项题库)
- app/public/data/fujian/kaoqing.json (福建考情与岗位数据)
"""

from __future__ import annotations

import base64
import json
import math
import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "app" / "public"
DATA_DIR = PUBLIC_DIR / "data"

CANONICAL_SEC_IDS = {"sec1", "sec2", "sec3", "sec4", "sec5", "sec6"}
ASSET_REF_RE = re.compile(r"\./data/papers/assets/[^\s\"'<>)]+")


def load_strict_json(path: Path) -> dict:
    def reject_const(val: str):
        raise ValueError(f"{path.name} 包含非法 JSON 数值常量: {val}")

    text = path.read_text(encoding="utf-8")
    return json.loads(text, parse_constant=reject_const)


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

    base64_img_count = 0
    disputed_count = 0

    for idx, q in enumerate(questions, start=1):
        assert q["id"] == idx, f"{pid} 题号不连续: 期望 {idx}，实际 {q['id']}"
        assert q["sectionId"] in sec_ids, f"{pid} Q{idx} 无效 sectionId"
        assert isinstance(q["stem"], str) and q["stem"].strip(), f"{pid} Q{idx} 题干为空"
        assert "![" not in q["stem"] and "<ins>" not in q["stem"], f"{pid} Q{idx} 题干残留原始标签"
        assert isinstance(q.get("subType"), str) and q["subType"].strip(), f"{pid} Q{idx} 缺少 subType"

        opts = q["options"]
        for opt_k in ("A", "B", "C", "D"):
            assert opt_k in opts and isinstance(opts[opt_k], str) and opts[opt_k].strip(), (
                f"{pid} Q{idx} 缺少选项 {opt_k}"
            )
            assert "![" not in opts[opt_k] and "<ins>" not in opts[opt_k], f"{pid} Q{idx} 选项 {opt_k} 残留原始标签"
            if "<img " in opts[opt_k]:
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
                base64_img_count += 1
                raw = base64.b64decode(q["img"].split(",", 1)[1])
                assert raw[:8] == b"\x89PNG\r\n\x1a\n", f"{pid} Q{idx} PNG 解码校验失败"
            else:
                verify_asset_path(q["img"], f"{pid} Q{idx} img", verified_assets)
            assert len(imgs) >= 1 and imgs[0] == q["img"], f"{pid} Q{idx} imgs 与 img 不一致"
        for im in imgs:
            if not im.startswith("data:image/"):
                verify_asset_path(im, f"{pid} Q{idx} imgs[]", verified_assets)

        # 解析配图校验
        ana_imgs = q.get("analysisImgs", [])
        assert isinstance(ana_imgs, list), f"{pid} Q{idx} analysisImgs 应为数组"
        for im in ana_imgs:
            verify_asset_path(im, f"{pid} Q{idx} analysisImgs[]", verified_assets)

        if q.get("disputed"):
            disputed_count += 1
            assert isinstance(q["altAnswers"], list) and len(q["altAnswers"]) >= 1
            for alt in q["altAnswers"]:
                assert alt in ("A", "B", "C", "D") and alt != q["answer"]
            assert q.get("analysis", "").strip()

    if pid == "fj-2026-xingce":
        assert len(questions) == 120
        assert len(sections) == 6
        assert base64_img_count == 9, f"fj-2026-xingce 期望 9 张精校 Base64 图，实际 {base64_img_count}"
        assert disputed_count >= 6, f"fj-2026-xingce 期望 >=6 道争议题，实际 {disputed_count}"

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


def validate_kaoqing() -> dict:
    p = DATA_DIR / "fujian" / "kaoqing.json"
    size_kb = p.stat().st_size / 1024
    assert size_kb <= 800, f"kaoqing.json 超过 800KB 限制: {size_kb:.1f}KB"

    data = load_strict_json(p)
    assert data.get("updatedAt")
    assert len(data["scoreRule"]["moduleWeights"]) == 6

    city_stats = data["cityStats"]
    assert len(city_stats) == 11, f"期望覆盖福建11个考区，实际 {len(city_stats)}"
    cities_in_stats = set()
    for cs in city_stats:
        assert cs["city"].strip(), "cityStats 中存在空地市"
        cities_in_stats.add(cs["city"])
        for nf in (
            "avgEntryScore",
            "medianEntryScore",
            "p25",
            "p75",
            "minEntryScore",
            "maxEntryScore",
            "positionCount",
            "avgCompetition",
        ):
            v = cs[nf]
            assert isinstance(v, (int, float)) and not math.isnan(v) and v > 0, (
                f"{cs['city']}.{nf} 异常: {v}"
            )
        assert (
            cs["minEntryScore"]
            <= cs["p25"]
            <= cs["medianEntryScore"]
            <= cs["p75"]
            <= cs["maxEntryScore"]
        ), f"{cs['city']} 分位数单调性异常"
        assert cs["dataNote"].strip()

    positions = data["positions"]
    assert len(positions) >= 300, f"岗位数量过少: {len(positions)}"
    dist_sum = sum(b["count"] for b in data["scoreDistribution"])
    assert dist_sum == len(positions), f"分布桶总数 {dist_sum} != 岗位总数 {len(positions)}"

    seen_ids = set()
    official_cnt = 0
    estimated_cnt = 0
    for pos in positions:
        pid = pos["id"]
        assert pid and pid not in seen_ids, f"重复或空岗位 id: {pid}"
        seen_ids.add(pid)
        for sf in ("city", "county", "department", "jobTitle", "category", "major", "education", "politicalStatus", "source"):
            assert isinstance(pos[sf], str) and pos[sf].strip(), f"{pid} 字段 {sf} 为空"
        assert pos["city"] in cities_in_stats, f"{pid} 地市不在 cityStats 中: {pos['city']}"
        assert isinstance(pos["recruitCount"], int) and pos["recruitCount"] >= 1
        assert isinstance(pos["freshGradOnly"], bool)
        assert isinstance(pos["entryScore"], (int, float)) and 100 <= pos["entryScore"] <= 180
        assert isinstance(pos["entryScoreEstimated"], bool)
        if pos["entryScoreEstimated"]:
            estimated_cnt += 1
            assert "估算" in pos["source"] and "非官方实测" in pos["source"], (
                f"{pid} 为估算岗但 source 未明确说明口径"
            )
        else:
            official_cnt += 1
            assert "官方" in pos["source"], f"{pid} 为实测岗但 source 未标明官方来源"

    assert official_cnt == 33, f"期望 33 个官方实测岗，实际 {official_cnt}"
    assert estimated_cnt > 0, "缺少职位表估算样本"

    print(
        f"[validate] fujian/kaoqing.json PASS ({len(positions)}岗: "
        f"官方实测{official_cnt} + 职位表估算{estimated_cnt}, "
        f"11考区全覆盖, {size_kb:.1f}KB <= 800KB)"
    )
    return data


def main() -> None:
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
        f"{len(verified_assets)} local asset images verified)"
    )

    validate_banks(total_xc_q, verified_assets)
    validate_kaoqing()
    print("[validate] ALL CHECKS PASSED!")


if __name__ == "__main__":
    main()
