#!/usr/bin/env python3
"""
构建 2026 福建省考真题 JSON 数据包（行测 + 申论 + 索引）
从本地已校对的交互 HTML 真题中无损抽离题干、选项、资料分析材料、Base64 配图与参考答案，
并为申论 4 道大题附加紧扣材料原词的 100 分制采分点清单（rubric）。

输出目录：app/public/data/papers/
  - index.json
  - fj-2026-xingce.json
  - fj-2026-shenlun.json
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_DIR = ROOT_DIR.parent
SOURCE_PAPER_DIR = WORKSPACE_DIR / "2027届福建就业资料库" / "真题模拟试卷"

XINGCE_HTML = SOURCE_PAPER_DIR / "2026福建省考_行测真题试卷.html"
SHENLUN_HTML = SOURCE_PAPER_DIR / "2026福建省考_申论真题试卷.html"

OUT_DIR = ROOT_DIR / "app" / "public" / "data" / "papers"

# 福建省考实战推荐用时（总计 120 分钟）
RECOMMENDED_MINUTES = {
    "sec1": 12,  # 政治理论 20题
    "sec2": 10,  # 常识判断 15题
    "sec3": 32,  # 言语理解 30题
    "sec4": 12,  # 数量关系 10题
    "sec5": 32,  # 判断推理 30题
    "sec6": 22,  # 资料分析 15题
}

# 回忆版常见机构争议题标注（用于前端“争议题区间估分”与解析提示）
DISPUTED_QUESTIONS = {
    24: {
        "altAnswers": ["C"],
        "analysis": "【回忆版争议提示】原回忆版试卷印刷未标出具体横线位置，若将“刘备”“关汉卿”“北魏地理学家郦道元”三处均划入横线，则无误项为3处（C）；若仅划入其中两处及错误项（“河南省”“唐代天文学家郭守敬”），则无误项为2处（B）。默认参考答案为B，备选C。",
    },
    76: {
        "altAnswers": ["A"],
        "analysis": "【回忆版图推争议提示】本题为图形推理回忆复原图，部分机构按对称轴/旋转规律判C，也有机构按局部元素位置平移判A。默认参考答案为C，备选A。",
    },
    77: {
        "altAnswers": ["D"],
        "analysis": "【回忆版图推争议提示】本题为图形推理回忆复原图，主流机构按黑白块/线条数量规律判A，少数机构按相邻求同规律判D。默认参考答案为A，备选D。",
    },
    78: {
        "altAnswers": ["B"],
        "analysis": "【回忆版图推争议提示】本题为图形序列交换位置题，因回忆复原图细节存在细微差异，主流答案判C，部分解析判B。默认参考答案为C，备选B。",
    },
    79: {
        "altAnswers": ["D"],
        "analysis": "【回忆版立体图推争议提示】本题考察8白4黑正方体组合长方体的外表面展开图，因展开面黑白位置在回忆复原中存在视角争议，主流答案判B，备选D。",
    },
    80: {
        "altAnswers": ["A"],
        "analysis": "【回忆版立体图推争议提示】本题考察双正方体组合长方体的外表面展开图匹配，主流机构解析判C，部分机构结合公共边方向判A。默认参考答案为C，备选A。",
    },
}

# 2026 福建申论（通用卷）4 道大题采分点清单（各题分值之和严格等于 15 / 20 / 25 / 40）
SHENLUN_RUBRICS = {
    1: [
        {
            "id": "t1-1",
            "point": "活化工业遗产与科技赋能：融合数字光影、AR、全息投影等现代科技，唤醒工业遗址与历史意象，实现历史与现代“新旧互生”及沉浸式交互体验。",
            "keywords": ["工业遗产", "AR", "数字光影", "全息投影", "新旧互生", "科技"],
            "score": 2.5,
        },
        {
            "id": "t1-2",
            "point": "弹性规划与预留生长空间：坚持“绣花”细活慢活与“微更新、轻干预”原则，允许弹性化交付、预留10%-15%可生长空间，边建边完善（引入智能楼宇降耗、完善“15分钟生活圈”）。",
            "keywords": ["微更新", "轻干预", "弹性", "可生长空间", "15分钟生活圈", "智能楼宇"],
            "score": 2.5,
        },
        {
            "id": "t1-3",
            "point": "推动产城融合与资源共享：打造“校园-社区-产业”融合模式，打破物理与心理围墙，开放高校公共资源反哺市民，校企共建产学研平台孵化科创项目、带动就业。",
            "keywords": ["产城融合", "校园-社区-产业", "围墙", "反哺", "产学研", "就业"],
            "score": 2.5,
        },
        {
            "id": "t1-4",
            "point": "坚持群众路线与共情共建：设计团队深入一线与村民同吃同住、入户访谈，充分听取师生和市民意见、邀请居民参与决策，保留传统工艺与历史记忆，夯实群众基础。",
            "keywords": ["入户访谈", "参与决策", "共情共建", "听取", "群众基础", "同吃同住"],
            "score": 2.5,
        },
        {
            "id": "t1-5",
            "point": "精益施工与技术创新保质：专业团队驻场把关，运用碳纤维加固等现代技术兼顾古建人文精髓与功能安全（提升抗震等级），采取白天切割、夜间无声装配减少扰民，高质高效交付。",
            "keywords": ["碳纤维", "驻场", "减少扰民", "无声装配", "修旧如旧", "抗震"],
            "score": 2.5,
        },
        {
            "id": "t1-6",
            "point": "坚持全周期服务与文化IP产业化：团队从立项到运营全程陪伴，通过招投标引入专业文化咨询机构，推动文化IP产业化与跨界展示，将文化赋能转化为经济新动能。",
            "keywords": ["全周期", "招投标", "文化IP", "产业化", "经济新动能", "运营"],
            "score": 2.5,
        },
    ],
    2: [
        {
            "id": "t2-1",
            "point": "【问题】行政权限与经济体量不匹配：头部镇经济与人口规模已达小型县城但仍为建制镇，存在“小马拉大车”“镇级帽子、县级担子”现象，行政权限与资源配置不足，外来人口多导致社会治安、公共卫生等基层治理压力大。",
            "keywords": ["小马拉大车", "行政", "权限", "建制镇", "基层治理", "资源配置"],
            "score": 2.0,
        },
        {
            "id": "t2-2",
            "point": "【问题】用地紧张制约企业成长：企业密集、镇区拥挤，中小企业供地不足，影响新技术上新产线，导致部分有成长性的企业外流（“远走他乡”）。",
            "keywords": ["用地紧张", "供地", "拥挤", "远走他乡", "新产线", "企业"],
            "score": 2.0,
        },
        {
            "id": "t2-3",
            "point": "【问题】公共服务与基础设施配套滞后：与快速发展的经济相比，医疗、教育、城市绿化等公共服务配套仍存在明显差距。",
            "keywords": ["公共服务", "医疗", "教育", "绿化", "配套", "基础设施"],
            "score": 2.0,
        },
        {
            "id": "t2-4",
            "point": "【问题】产业转型路径面临抉择压力：经济形势复杂、行业风口多变，在坚守传统制造业与向新兴产业战略转型之间承压。",
            "keywords": ["转型", "传统制造业", "新兴产业", "风口", "产业"],
            "score": 2.0,
        },
        {
            "id": "t2-5",
            "point": "【建议】推进“强镇扩权”，优化治理体制：下放与经济体量相匹配的行政管理权限与资源配置能力，增强基层治理与服务供给能力，破解“小马拉大车”。",
            "keywords": ["强镇扩权", "扩权", "权限", "资源配置", "基层治理"],
            "score": 2.5,
        },
        {
            "id": "t2-6",
            "point": "【建议】融入区域格局并盘活存量土地：主动借力中心城市“强城行动”与高铁联通等区位条件融入大城市发展格局，盘活多年低效腾退土地，破解用地瓶颈。",
            "keywords": ["强城行动", "区域", "低效", "腾退土地", "高铁", "招商"],
            "score": 2.5,
        },
        {
            "id": "t2-7",
            "point": "【建议】推进产城融合，补齐公共服务短板：加大医疗、教育、绿化等公共服务配套建设，发挥“半城半乡”优势，吸引青年人才安家落户和外迁企业逐步回归。",
            "keywords": ["产城融合", "公共服务", "配套", "青年人才", "回归", "安家"],
            "score": 2.5,
        },
        {
            "id": "t2-8",
            "point": "【建议】深耕优势集群，打造高能级创新平台：坚持主业深耕完整产业链并顺应风口创新适配，积极招引智能制造等新兴产业；建设“万亩千亿”等高能级产业平台，依托“自贸+保税+跨境”开放赋能与行业协会协同创新中心提升配套能力。",
            "keywords": ["产业集群", "产业链", "高能级平台", "万亩千亿", "协同创新", "智能制造"],
            "score": 2.5,
        },
        {
            "id": "t2-9",
            "point": "【结构与逻辑】层次分明、问题与建议一一对应：明确分“存在问题”“解决建议”两部分作答，条理清晰、符合调研汇报语境且符合字数上限。",
            "keywords": ["存在问题", "解决建议", "一、", "二、"],
            "score": 2.0,
        },
    ],
    3: [
        {
            "id": "t3-1",
            "point": "权威背景与公益定位：点明由Z市市场监管局会同有关部门成立、采取政校协同办学模式，依托大学城高校师资与社会机构资源，已免费培训20多万人次，专注赋能个体工商户提升生存能力与经营水平。",
            "keywords": ["市场监管局", "政校协同", "免费", "高校师资", "20多万人次", "赋能"],
            "score": 3.0,
        },
        {
            "id": "t3-2",
            "point": "灵活便捷的参训网络：建有14个分院方便个体工商户就近学习，采取线上线下相结合授课方式，打破时空限制，提升学习便利性。",
            "keywords": ["14个分院", "就近", "线上线下", "时空限制", "便利"],
            "score": 3.0,
        },
        {
            "id": "t3-3",
            "point": "按需定制接地气的实战课程：围绕个体户实际需求“缺什么补什么”，教授网店装修优化、关键词设置、平台算法适配、短视频制作及经营管理等实用技能，听得懂、用得上。",
            "keywords": ["实战", "网店", "短视频", "经营管理", "缺什么", "用得上"],
            "score": 4.0,
        },
        {
            "id": "t3-4",
            "point": "品牌培育与知识产权全链条护航：特邀知识产权专家授课，提供品牌打造、商标申报、维权保护等系列支持，助推老字号与特色商户规范化、品牌化发展。",
            "keywords": ["知识产权", "品牌", "商标", "维权", "老字号"],
            "score": 3.5,
        },
        {
            "id": "t3-5",
            "point": "同行互助圈与“大企帮小店”结对：搭建同行经验分享与信息互通平台，创新推广“大企帮小店”结对机制，精准匹配龙头企业资源指导产品定位与店铺升级，打破“单打独斗”。",
            "keywords": ["大企帮小店", "结对", "同行", "交流", "单打独斗", "资源"],
            "score": 4.0,
        },
        {
            "id": "t3-6",
            "point": "全流程政策帮办与数字化增值服务：提供“个转企”一站式咨询与全程帮办，上线“个体户您好”APP提供开店选址、装修标准及“入市”辅导，并开展分型分类培育。",
            "keywords": ["个转企", "一站式", "帮办", "个体户您好", "APP", "分型分类"],
            "score": 4.0,
        },
        {
            "id": "t3-7",
            "point": "宣传文体规范与行动号召：标题醒目、语言亲切流畅、条理清晰（善用实效案例增信），文末发出明确的免费报名参训号召。",
            "keywords": ["报名", "欢迎", "个体工商户", "免费"],
            "score": 3.5,
        },
    ],
    4: [
        {
            "id": "t4-1",
            "point": "立意精准深刻（切合“宽而有制，从容以和”与社会治理）：准确把握“宽”（包容审慎、民生温度、激发活力）、“制”（规则底线、精细治理、秩序规范）、“和”（活力与秩序共生、多元和谐共治）的辩证关系。",
            "keywords": ["宽而有制", "从容以和", "包容", "秩序", "烟火气", "社会治理"],
            "score": 8.0,
        },
        {
            "id": "t4-2",
            "point": "分论点结构清晰、层层递进：围绕“以宽赋能（破除一刀切与政策悬空）—以制护航（建章立制、一街一策与权责明晰）—以和致远（刚柔并济、多元共治实现长效共生）”搭建严谨议论文框架，首尾呼应。",
            "keywords": ["一刀切", "精细化", "一街一策", "平衡", "共治", "活力"],
            "score": 8.0,
        },
        {
            "id": "t4-3",
            "point": "紧扣材料并联系实际（论据充实）：恰当化用材料4中A区“口径不明、打游击”与B区“外摆申请制、自检抽查、三次退出”对比，并能自然联系材料1-3（城市更新弹性空间、强镇治理、个体户赋能）或现实社会治理实践展开论证。",
            "keywords": ["外摆", "申请", "底线", "柔性执法", "基层", "服务"],
            "score": 8.0,
        },
        {
            "id": "t4-4",
            "point": "辩证思维与治理高度（见解深刻）：剖析“管与放”“宽与严”“政府监管与主体自律”的辩证统一，提出转变懒政思维、明确执行口径、数字化赋能与信用退出机制等务实深刻的思考。",
            "keywords": ["辩证", "自律", "监管", "机制", "治理现代化", "担当"],
            "score": 8.0,
        },
        {
            "id": "t4-5",
            "point": "语言表达与标题文采：标题凝练切题；语言流畅得体、富有政论感染力，过渡自然。",
            "keywords": ["社会治理", "治理", "秩序", "温度"],
            "score": 5.0,
        },
        {
            "id": "t4-6",
            "point": "字数与卷面规范：严格控制在1000–1200字区间，分段合理，无明显语病或逻辑硬伤。",
            "keywords": ["宽", "制", "和"],
            "score": 3.0,
        },
    ],
}


def extract_js_json(html_path: Path, var_name: str) -> dict:
    text = html_path.read_text(encoding="utf-8")
    pattern = rf"const\s+{re.escape(var_name)}\s*=\s*(\{{.*?\}});\s*\r?\n"
    m = re.search(pattern, text, re.S)
    if not m:
        raise ValueError(f"未在 {html_path} 中找到变量 {var_name}")
    return json.loads(m.group(1))


def find_section_id(qid: int, sections: list[dict]) -> str:
    for sec in sections:
        if sec["start"] <= qid <= sec["end"]:
            return sec["id"]
    raise ValueError(f"题号 {qid} 未匹配到任何模块")


def build_xingce() -> dict:
    raw = extract_js_json(XINGCE_HTML, "EXAM_DATA")
    default_answers = raw.get("defaultAnswers", "")

    sections = []
    for sec in raw["sections"]:
        sid = sec["id"]
        sections.append(
            {
                "id": sid,
                "name": sec["name"],
                "title": sec["title"],
                "start": int(sec["start"]),
                "end": int(sec["end"]),
                "weight": round(float(sec["weight"]), 6),
                "recommendedMinutes": RECOMMENDED_MINUTES[sid],
            }
        )

    materials = []
    for idx, mat in enumerate(raw.get("daMaterials", []), start=1):
        materials.append(
            {
                "id": f"mat{idx}",
                "start": int(mat["start"]),
                "end": int(mat["end"]),
                "title": mat["title"].strip(),
                "html": mat["html"],
            }
        )

    questions = []
    for q in raw["questions"]:
        qid = int(q["id"])
        ans = (q.get("answer") or "").strip().upper()
        if not ans and qid <= len(default_answers):
            ans = default_answers[qid - 1].upper()

        dispute_meta = DISPUTED_QUESTIONS.get(qid)
        options = {k: str(q["options"][k]) for k in ("A", "B", "C", "D")}

        questions.append(
            {
                "id": qid,
                "sectionId": find_section_id(qid, sections),
                "stem": q["stem"],
                "options": options,
                "isHtmlOpts": bool(q.get("is_html_opts", False)),
                "img": q.get("img") or "",
                "answer": ans,
                "disputed": dispute_meta is not None,
                "altAnswers": list(dispute_meta["altAnswers"]) if dispute_meta else [],
                "analysis": dispute_meta["analysis"] if dispute_meta else "",
            }
        )

    return {
        "id": "fj-2026-xingce",
        "title": "2026年福建省公务员录用考试《行政职业能力测验》真题（回忆版）",
        "subject": "xingce",
        "province": "福建",
        "year": 2026,
        "durationMinutes": 120,
        "totalScore": 100,
        "sections": sections,
        "materials": materials,
        "questions": questions,
    }


def build_shenlun() -> dict:
    raw = extract_js_json(SHENLUN_HTML, "SHENLUN_DATA")

    materials = [
        {
            "id": m["id"],
            "title": m["title"],
            "paragraphs": list(m["paragraphs"]),
        }
        for m in raw["materials"]
    ]

    tasks = []
    for t in raw["tasks"]:
        tid = int(t["id"])
        rubric = SHENLUN_RUBRICS[tid]
        rubric_sum = round(sum(item["score"] for item in rubric), 4)
        if abs(rubric_sum - float(t["score"])) > 1e-6:
            raise ValueError(
                f"申论第 {tid} 题采分点总分 {rubric_sum} != 题目满分 {t['score']}"
            )
        tasks.append(
            {
                "id": tid,
                "label": t["label"],
                "title": t["title"],
                "score": int(t["score"]),
                "limitText": t["limitText"],
                "minChars": int(t.get("minChars", 0)),
                "maxChars": int(t.get("maxChars", 0)),
                "materialHint": t["materialHint"],
                "prompt": t["prompt"],
                "requirements": list(t["requirements"]),
                "rubric": rubric,
            }
        )

    return {
        "id": "fj-2026-shenlun",
        "title": "2026年公务员多省联考《申论》真题（福建通用卷）",
        "subject": "shenlun",
        "province": "福建",
        "year": 2026,
        "durationMinutes": 150,
        "totalScore": 100,
        "materials": materials,
        "tasks": tasks,
    }


def build_index(xingce: dict, shenlun: dict) -> dict:
    img_cnt = sum(1 for q in xingce["questions"] if q["img"])
    disputed_cnt = sum(1 for q in xingce["questions"] if q["disputed"])
    return {
        "version": "1.0",
        "papers": [
            {
                "id": xingce["id"],
                "title": xingce["title"],
                "shortTitle": "2026福建行测真题",
                "subject": "xingce",
                "province": "福建",
                "year": 2026,
                "examType": "通用卷",
                "questionCount": len(xingce["questions"]),
                "durationMinutes": xingce["durationMinutes"],
                "totalScore": xingce["totalScore"],
                "file": "data/papers/fj-2026-xingce.json",
                "tags": [
                    "2026联考",
                    "福建A类",
                    f"{len(xingce['questions'])}题",
                    f"含{img_cnt}图",
                    f"标注{disputed_cnt}争议题",
                ],
                "sourceNote": "无损抽离自本地已校对2026福建省考行测回忆版真题（含3篇资料分析材料、9张高清Base64配图、120题参考答案及争议题区间估分标注）",
            },
            {
                "id": shenlun["id"],
                "title": shenlun["title"],
                "shortTitle": "2026福建申论真题",
                "subject": "shenlun",
                "province": "福建",
                "year": 2026,
                "examType": "通用卷",
                "questionCount": len(shenlun["tasks"]),
                "durationMinutes": shenlun["durationMinutes"],
                "totalScore": shenlun["totalScore"],
                "file": "data/papers/fj-2026-shenlun.json",
                "tags": [
                    "2026联考",
                    "福建通用卷",
                    "4材料4大题",
                    "含采分点核分",
                ],
                "sourceNote": "无损抽离自本地已校对2026福建省考申论通用卷（4篇给定材料、4道大题，并配套紧扣材料原词的15/20/25/40分制采分点清单）",
            },
        ],
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    xingce = build_xingce()
    shenlun = build_shenlun()
    index = build_index(xingce, shenlun)

    (OUT_DIR / "fj-2026-xingce.json").write_text(
        json.dumps(xingce, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    (OUT_DIR / "fj-2026-shenlun.json").write_text(
        json.dumps(shenlun, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (OUT_DIR / "index.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    xc_size = (OUT_DIR / "fj-2026-xingce.json").stat().st_size / 1024
    sl_size = (OUT_DIR / "fj-2026-shenlun.json").stat().st_size / 1024
    print(
        f"[build_papers] OK: xingce={len(xingce['questions'])}题 ({xc_size:.1f}KB), "
        f"shenlun={len(shenlun['tasks'])}题 ({sl_size:.1f}KB)"
    )


if __name__ == "__main__":
    main()
