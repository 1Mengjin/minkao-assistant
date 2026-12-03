#!/usr/bin/env python3
"""
全面校验生成的 JSON 数据包合法性、完整性与口径诚实性：
- app/public/data/papers/index.json
- app/public/data/papers/fj-2026-xingce.json
- app/public/data/papers/fj-2026-shenlun.json
- app/public/data/fujian/kaoqing.json
"""

from __future__ import annotations

import base64
import json
import math
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "app" / "public" / "data"


def load_strict_json(path: Path) -> dict:
    def reject_const(val: str):
        raise ValueError(f"{path.name} 包含非法 JSON 数值常量: {val}")

    text = path.read_text(encoding="utf-8")
    return json.loads(text, parse_constant=reject_const)


def validate_index() -> dict:
    p = DATA_DIR / "papers" / "index.json"
    data = load_strict_json(p)
    assert data.get("version") == "1.0", "index.json version 应为 1.0"
    papers = data.get("papers", [])
    assert len(papers) == 2, f"期望 2 套内置试卷，实际 {len(papers)}"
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
    for item in papers:
        for k in req_fields:
            assert k in item and item[k] not in (None, ""), f"index.json 缺少字段 {k}"
        target = ROOT_DIR / "app" / "public" / item["file"]
        assert target.exists(), f"index.json 引用的文件不存在: {target}"
    print("[validate] index.json PASS (2 papers)")
    return data


def validate_xingce() -> dict:
    p = DATA_DIR / "papers" / "fj-2026-xingce.json"
    data = load_strict_json(p)
    assert data["id"] == "fj-2026-xingce"
    assert data["subject"] == "xingce"
    assert data["durationMinutes"] == 120
    assert data["totalScore"] == 100

    sections = data["sections"]
    assert len(sections) == 6, f"期望 6 个模块，实际 {len(sections)}"
    rec_min_sum = sum(s["recommendedMinutes"] for s in sections)
    assert rec_min_sum == 120, f"推荐用时总和应为 120，实际 {rec_min_sum}"
    weight_total = sum((s["end"] - s["start"] + 1) * s["weight"] for s in sections)
    assert abs(weight_total - 100.0) < 0.01, f"模块加权满分应为 100，实际 {weight_total}"

    materials = data["materials"]
    assert len(materials) == 3, f"期望 3 篇资料分析材料，实际 {len(materials)}"
    for m in materials:
        assert m["id"] and m["title"] and m["html"].strip()

    questions = data["questions"]
    assert len(questions) == 120, f"期望 120 题，实际 {len(questions)}"

    img_count = 0
    disputed_count = 0
    html_opts_count = 0
    sec_ids = {s["id"] for s in sections}

    for idx, q in enumerate(questions, start=1):
        assert q["id"] == idx, f"题号不连续: 期望 {idx}，实际 {q['id']}"
        assert q["sectionId"] in sec_ids, f"Q{idx} 无效 sectionId"
        assert isinstance(q["stem"], str) and q["stem"].strip(), f"Q{idx} 题干为空"
        opts = q["options"]
        for opt_k in ("A", "B", "C", "D"):
            assert opt_k in opts and isinstance(opts[opt_k], str) and opts[opt_k].strip(), (
                f"Q{idx} 缺少选项 {opt_k}"
            )
        assert q["answer"] in ("A", "B", "C", "D"), f"Q{idx} 答案无效: {q['answer']}"
        if q.get("isHtmlOpts"):
            html_opts_count += 1
        if q.get("img"):
            img_count += 1
            assert q["img"].startswith("data:image/png;base64,"), f"Q{idx} 图片格式异常"
            raw = base64.b64decode(q["img"].split(",", 1)[1])
            assert raw[:8] == b"\x89PNG\r\n\x1a\n", f"Q{idx} PNG 解码校验失败"
        if q.get("disputed"):
            disputed_count += 1
            assert isinstance(q["altAnswers"], list) and len(q["altAnswers"]) >= 1
            for alt in q["altAnswers"]:
                assert alt in ("A", "B", "C", "D") and alt != q["answer"]
            assert q.get("analysis", "").strip()

    assert img_count == 9, f"期望 9 张 Base64 配图，实际 {img_count}"
    assert disputed_count >= 5, f"期望至少 5 道争议题标注，实际 {disputed_count}"
    size_kb = p.stat().st_size / 1024
    print(
        f"[validate] fj-2026-xingce.json PASS (120题, 9张有效PNG图, "
        f"{disputed_count}道争议题, {html_opts_count}题HTML分数选项, {size_kb:.1f}KB)"
    )
    return data


def validate_shenlun() -> dict:
    p = DATA_DIR / "papers" / "fj-2026-shenlun.json"
    data = load_strict_json(p)
    assert data["id"] == "fj-2026-shenlun"
    assert data["subject"] == "shenlun"
    assert data["durationMinutes"] == 150
    assert data["totalScore"] == 100

    materials = data["materials"]
    assert len(materials) == 4, f"期望 4 篇材料，实际 {len(materials)}"
    for m in materials:
        assert m["id"] and m["title"]
        assert isinstance(m["paragraphs"], list) and len(m["paragraphs"]) >= 5

    tasks = data["tasks"]
    assert len(tasks) == 4, f"期望 4 道大题，实际 {len(tasks)}"
    expected_scores = [15, 20, 25, 40]
    for t, exp_score in zip(tasks, expected_scores):
        assert t["score"] == exp_score, f"第 {t['id']} 题满分期望 {exp_score}，实际 {t['score']}"
        rubric = t.get("rubric", [])
        assert len(rubric) >= 5, f"第 {t['id']} 题采分点过少"
        rsum = round(sum(float(r["score"]) for r in rubric), 4)
        assert abs(rsum - exp_score) < 1e-6, (
            f"第 {t['id']} 题采分点总和 {rsum} != 满分 {exp_score}"
        )
        for r in rubric:
            assert r["id"] and r["point"].strip()
            assert isinstance(r["keywords"], list) and len(r["keywords"]) >= 3
            assert r["score"] > 0

    size_kb = p.stat().st_size / 1024
    total_pts = sum(len(t["rubric"]) for t in tasks)
    print(
        f"[validate] fj-2026-shenlun.json PASS (4材料, 4大题, 满分15/20/25/40严格匹配, "
        f"共{total_pts}条采分点, {size_kb:.1f}KB)"
    )
    return data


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
    validate_index()
    validate_xingce()
    validate_shenlun()
    validate_kaoqing()
    print("[validate] ALL CHECKS PASSED!")


if __name__ == "__main__":
    main()
