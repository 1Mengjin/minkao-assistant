#!/usr/bin/env python3
"""
通用多省历年真题数据包构建脚本（复用 scripts/build_papers.py 解析器）。

输入目录（位于工作区同级）：
- liaoning: 辽宁考情资料/辽宁省考历年真题_2008-2026/

输出目录（独立隔离，不影响福建既有数据）：
- app/public/data/provinces/<province_id>/
  - papers/index.json
  - papers/<prefix>-*.json
  - papers/assets/<paper-id>/*
  - banks/index.json + sec1.json .. sec6.json
  - exam_trends.json
并自动更新 app/public/data/provinces.json 中对应省份的 capabilities 与 dataPaths。
"""

from __future__ import annotations

import argparse
import json
import shutil
from collections import Counter
from pathlib import Path
from typing import Any

import build_papers as bp
from province_utils import (
    DATA_DIR,
    PROVINCES_INDEX_PATH,
    WORKSPACE_DIR,
    load_provinces_registry,
    write_json,
)

PROVINCE_PAPER_CONFIGS: dict[str, dict[str, Any]] = {
    "liaoning": {
        "short_name": "辽宁",
        "id_prefix": "ln",
        "source_dir": WORKSPACE_DIR / "辽宁考情资料" / "辽宁省考历年真题_2008-2026",
    },
}


def build_province(province_id: str) -> None:
    cfg = PROVINCE_PAPER_CONFIGS.get(province_id)
    if not cfg:
        raise ValueError(f"未配置的省份: {province_id}（可选: {', '.join(PROVINCE_PAPER_CONFIGS)}）")

    source_dir: Path = cfg["source_dir"]
    if not source_dir.exists():
        raise FileNotFoundError(f"找不到 {province_id} 真题源目录: {source_dir}")

    short_name: str = cfg["short_name"]
    id_prefix: str = cfg["id_prefix"]

    prov_out_dir = DATA_DIR / "provinces" / province_id
    papers_dir = prov_out_dir / "papers"
    assets_dir = papers_dir / "assets"
    banks_dir = prov_out_dir / "banks"
    bank_url_prefix = f"data/provinces/{province_id}/banks"
    asset_url_prefix = f"./data/provinces/{province_id}/papers/assets"

    # 清理旧输出
    papers_dir.mkdir(parents=True, exist_ok=True)
    for old_json in papers_dir.glob("*.json"):
        old_json.unlink()
    if assets_dir.exists():
        shutil.rmtree(assets_dir)
    assets_dir.mkdir(parents=True, exist_ok=True)

    # 临时切换 build_papers 模块上下文（完成后恢复，避免影响同进程后续调用）
    orig = (
        bp.OUT_PAPERS_DIR,
        bp.OUT_ASSETS_DIR,
        bp.OUT_BANKS_DIR,
        bp.OUT_FUJIAN_DIR,
        bp.CURRENT_ID_PREFIX,
        bp.CURRENT_PROVINCE_SHORT,
        bp.CURRENT_ASSET_URL_PREFIX,
    )
    bp.OUT_PAPERS_DIR = papers_dir
    bp.OUT_ASSETS_DIR = assets_dir
    bp.OUT_BANKS_DIR = banks_dir
    bp.OUT_FUJIAN_DIR = prov_out_dir
    bp.CURRENT_ID_PREFIX = id_prefix
    bp.CURRENT_PROVINCE_SHORT = short_name
    bp.CURRENT_ASSET_URL_PREFIX = asset_url_prefix

    try:
        papers_by_id: dict[str, dict] = {}
        metas: list[dict] = []
        xingce_papers: list[dict] = []
        shenlun_papers: list[dict] = []

        md_files = sorted(p for p in source_dir.rglob("*.md") if p.name != "README.md")
        for md_path in md_files:
            if "行测" in md_path.name:
                paper, meta = bp.parse_xingce_markdown(md_path)
                xingce_papers.append(paper)
            elif "申论" in md_path.name:
                paper, meta = bp.parse_shenlun_markdown(md_path)
                shenlun_papers.append(paper)
            else:
                raise ValueError(f"无法识别科目的文件: {md_path}")

            if paper["id"] in papers_by_id:
                raise ValueError(f"试卷 ID 冲突: {paper['id']} ({md_path})")
            paper["province"] = short_name
            meta["province"] = short_name
            meta["file"] = f"data/provinces/{province_id}/papers/{paper['id']}.json"
            papers_by_id[paper["id"]] = paper
            metas.append(meta)

        metas.sort(
            key=lambda m: (
                -m["year"],
                0 if m["subject"] == "xingce" else 1,
                bp.EXAM_TYPE_ORDER.get(m["examType"], 99),
                m["id"],
            )
        )

        for meta in metas:
            pid = meta["id"]
            paper = papers_by_id[pid]
            out_path = papers_dir / f"{pid}.json"
            if paper["subject"] == "xingce":
                out_path.write_text(
                    json.dumps(paper, ensure_ascii=False, separators=(",", ":")),
                    encoding="utf-8",
                )
            else:
                out_path.write_text(
                    json.dumps(paper, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )

        write_json(papers_dir / "index.json", {"version": "1.0", "papers": metas}, compact=False)

        # 构建专项题库并修正各模块文件路径
        bank_index = bp.build_question_banks(xingce_papers)
        for mod in bank_index.get("modules", []):
            mod["file"] = f"{bank_url_prefix}/{mod['id']}.json"
        write_json(banks_dir / "index.json", bank_index, compact=False)

        # 构建命题与考频数据
        trends_payload = bp.build_exam_trends(xingce_papers, shenlun_papers)
        all_years = sorted({m["year"] for m in metas})
        year_range = [all_years[0], all_years[-1]] if all_years else [2026, 2026]
        if "meta" in trends_payload:
            trends_payload["meta"]["province"] = province_id
            trends_payload["meta"]["honestyNote"] = (
                f"基于已收录{short_name}{len(xingce_papers)}套行测"
                f"({trends_payload['meta'].get('xingceQuestionCount', 0)}题)与"
                f"{len(shenlun_papers)}套申论"
                f"({trends_payload['meta'].get('shenlunTaskCount', 0)}大题)开源整理真题统计；"
                "多考点题按原子考点分别计次，占比分母为当前窗口已标注题量，仅作客观考频参考。"
            )
            trends_payload["meta"]["yearRange"] = year_range
        write_json(prov_out_dir / "exam_trends.json", trends_payload, compact=True)

        # 更新 provinces.json 能力开关与路径
        registry = load_provinces_registry(PROVINCES_INDEX_PATH)
        for prov in registry.get("provinces", []):
            if prov.get("id") == province_id:
                prov["capabilities"] = {
                    "hasKaoqing": bool((prov.get("capabilities") or {}).get("hasKaoqing", False)),
                    "hasTrends": True,
                    "hasPapers": True,
                    "hasBanks": True,
                }
                paths = prov.setdefault("dataPaths", {})
                paths["trends"] = f"data/provinces/{province_id}/exam_trends.json"
                paths["papersIndex"] = f"data/provinces/{province_id}/papers/index.json"
                paths["banksIndex"] = f"data/provinces/{province_id}/banks/index.json"
                break
        write_json(PROVINCES_INDEX_PATH, registry, compact=False)

        xc_cnt = sum(1 for m in metas if m["subject"] == "xingce")
        sl_cnt = sum(1 for m in metas if m["subject"] == "shenlun")
        asset_img_cnt = sum(1 for f in assets_dir.rglob("*") if f.is_file())
        print(
            f"[build_province_papers] OK ({province_id}): {len(metas)} papers "
            f"(xingce={xc_cnt}, shenlun={sl_cnt}), bank_total={bank_index['totalQuestions']}q, "
            f"copied_assets={asset_img_cnt} files, trends={len(trends_payload.get('modules', []))} modules"
        )
    finally:
        (
            bp.OUT_PAPERS_DIR,
            bp.OUT_ASSETS_DIR,
            bp.OUT_BANKS_DIR,
            bp.OUT_FUJIAN_DIR,
            bp.CURRENT_ID_PREFIX,
            bp.CURRENT_PROVINCE_SHORT,
            bp.CURRENT_ASSET_URL_PREFIX,
        ) = orig


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="构建多省历年真题、专项题库与考频数据包")
    parser.add_argument("--province", default="liaoning", choices=[*PROVINCE_PAPER_CONFIGS.keys(), "all"])
    args = parser.parse_args(argv)
    targets = list(PROVINCE_PAPER_CONFIGS.keys()) if args.province == "all" else [args.province]
    for pid in targets:
        build_province(pid)


if __name__ == "__main__":
    main()
