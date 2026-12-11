#!/usr/bin/env python3
"""
构建 2008–2026 福建省考历年真题数据包（50套：25行测 + 25申论）与跨年份行测专项题库。

数据源：
1. 2026 精校 HTML 真题（保留争议题区间估分标注、Base64 高清图、申论 100 分制采分点清单）：
   - 2027届福建就业资料库/真题模拟试卷/2026福建省考_行测真题试卷.html
   - 2027届福建就业资料库/真题模拟试卷/2026福建省考_申论真题试卷.html
   （同时从 2026/行测-统考.md 与 2026/申论-通用卷.md 补充每题解析、考点、参考答案）
2. 2008–2025 历年真题 Markdown 集合（48套）：
   - 2027届福建就业资料库/真题模拟试卷/福建省考历年真题_2008-2026/<year>/*.md

输出目录：
- app/public/data/papers/
  - index.json
  - fj-*.json (50套试卷)
  - assets/<paper-id>/<filename> (所有 Markdown 引用的本地配图)
- app/public/data/banks/
  - index.json
  - sec1.json .. sec6.json (跨年份行测六大模块专项题库)
"""

from __future__ import annotations

import html as html_lib
import json
import re
import shutil
from collections import Counter, defaultdict
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_DIR = ROOT_DIR.parent
SOURCE_PAPER_DIR = WORKSPACE_DIR / "2027届福建就业资料库" / "真题模拟试卷"
HISTORY_DIR = SOURCE_PAPER_DIR / "福建省考历年真题_2008-2026"

XINGCE_2026_HTML = SOURCE_PAPER_DIR / "2026福建省考_行测真题试卷.html"
SHENLUN_2026_HTML = SOURCE_PAPER_DIR / "2026福建省考_申论真题试卷.html"
XINGCE_2026_MD = HISTORY_DIR / "2026" / "行测-统考.md"
SHENLUN_2026_MD = HISTORY_DIR / "2026" / "申论-通用卷.md"

OUT_PAPERS_DIR = ROOT_DIR / "app" / "public" / "data" / "papers"
OUT_ASSETS_DIR = OUT_PAPERS_DIR / "assets"
OUT_BANKS_DIR = ROOT_DIR / "app" / "public" / "data" / "banks"

CANONICAL_SECTIONS = {
    "sec1": {"name": "政治理论", "baseWeight": 0.70, "baseMinutesPerQ": 0.60},
    "sec2": {"name": "常识判断", "baseWeight": 0.60, "baseMinutesPerQ": 0.67},
    "sec3": {"name": "言语理解", "baseWeight": 0.80, "baseMinutesPerQ": 1.07},
    "sec4": {"name": "数量关系", "baseWeight": 1.00, "baseMinutesPerQ": 1.20},
    "sec5": {"name": "判断推理", "baseWeight": 0.90, "baseMinutesPerQ": 1.07},
    "sec6": {"name": "资料分析", "baseWeight": 1.067, "baseMinutesPerQ": 1.47},
}

CN_NUMBERS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"]

# 2025/2026 福建省考标准六模块实战推荐用时（总计 120 分钟）
RECOMMENDED_MINUTES_6MOD = {
    "sec1": 12,
    "sec2": 10,
    "sec3": 32,
    "sec4": 12,
    "sec5": 32,
    "sec6": 22,
}

# 2026 回忆版常见机构争议题标注（用于前端“争议题区间估分”与解析提示）
DISPUTED_QUESTIONS_2026 = {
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
SHENLUN_RUBRICS_2026 = {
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

EXAM_TYPE_SLUG = {
    "统考": "",
    "通用卷": "tongyong",
    "省市卷": "shengshi",
    "县乡卷": "xianxiang",
    "行政执法": "zhifa",
    "县级卷": "xianji",
    "乡镇卷": "xiangzhen",
    "选调生": "xuandiaosheng",
    "春季": "chunji",
    "联考421": "lk421",
    "联考915": "lk915",
    "联考918": "lk918",
    "联考913": "lk913",
    "上半年": "shangbannian",
}

EXAM_TYPE_ORDER = {
    "通用卷": 1,
    "统考": 2,
    "省市卷": 3,
    "县乡卷": 4,
    "县级卷": 5,
    "乡镇卷": 6,
    "行政执法": 7,
    "选调生": 8,
    "春季": 9,
    "上半年": 10,
    "联考421": 11,
    "联考913": 12,
    "联考915": 13,
    "联考918": 14,
}


def make_paper_id(year: int, subject: str, exam_type: str) -> str:
    if year == 2026 and subject == "xingce":
        return "fj-2026-xingce"
    if year == 2026 and subject == "shenlun":
        return "fj-2026-shenlun"
    slug = EXAM_TYPE_SLUG.get(exam_type)
    if slug is None:
        raise ValueError(f"未知卷型用于生成 ID: {exam_type}")
    return f"fj-{year}-{subject}-{slug}" if slug else f"fj-{year}-{subject}"


def make_short_title(year: int, subject: str, exam_type: str) -> str:
    subj_cn = "行测" if subject == "xingce" else "申论"
    if exam_type in ("统考", "通用卷"):
        if year == 2025 and subject == "shenlun":
            return f"{year} 申论·通用卷"
        return f"{year} 福建{subj_cn}"
    return f"{year} {subj_cn}·{exam_type}"


def map_section_id(raw_name: str) -> str:
    if "政治" in raw_name:
        return "sec1"
    if "常识" in raw_name:
        return "sec2"
    if "言语" in raw_name:
        return "sec3"
    if "数量" in raw_name:
        return "sec4"
    if "判断" in raw_name:
        return "sec5"
    if "资料" in raw_name:
        return "sec6"
    raise ValueError(f"无法映射到标准六模块的模块名: {raw_name}")


def parse_frontmatter(text: str) -> dict[str, str]:
    m = re.match(r"^---\r?\n(.*?)\r?\n---\r?\n", text, re.S)
    meta: dict[str, str] = {}
    if not m:
        return meta
    for line in m.group(1).splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        meta[k.strip()] = v.strip().strip('"').strip("'")
    return meta


def copy_asset_image(md_path: Path, rel_img_path: str, paper_id: str, copied_map: dict[str, str]) -> str:
    src = (md_path.parent / rel_img_path).resolve()
    if not src.exists():
        raise FileNotFoundError(f"图片文件不存在: {src} (引用于 {md_path})")
    fname = src.name
    if fname in copied_map and copied_map[fname] != str(src):
        stem, suffix = src.stem, src.suffix
        idx = 2
        while f"{stem}_{idx}{suffix}" in copied_map:
            idx += 1
        fname = f"{stem}_{idx}{suffix}"
    copied_map[fname] = str(src)
    dest_dir = OUT_ASSETS_DIR / paper_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / fname
    if not dest.exists():
        shutil.copy2(src, dest)
    return f"./data/papers/assets/{paper_id}/{fname}"


def clean_plain_text(text: str, keep_underline_brackets: bool = True) -> str:
    """将 Markdown 中的 <ins> 等标签清理为干净纯文本，杜绝前端裸露 HTML 标签。"""
    s = text.replace("\r\n", "\n")
    # 填空横线：<ins>&nbsp;&nbsp;...</ins> -> ________
    s = re.sub(r"<ins>(?:&nbsp;|\s)+</ins>", "________", s)
    if keep_underline_brackets:
        s = re.sub(r"<ins>(.*?)</ins>", r"【\1】", s, flags=re.S)
    else:
        s = re.sub(r"<ins>(.*?)</ins>", r"\1", s, flags=re.S)
    s = s.replace("&nbsp;", " ")
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def extract_and_copy_images(
    text: str, md_path: Path, paper_id: str, copied_map: dict[str, str]
) -> tuple[str, list[str]]:
    """从文本中抽离所有 Markdown 图片语法，复制图片并返回 (清理后文本, 图片路径列表)。"""
    imgs: list[str] = []

    def _repl(m: re.Match) -> str:
        rel = m.group(1).strip()
        url = copy_asset_image(md_path, rel, paper_id, copied_map)
        imgs.append(url)
        return ""

    cleaned = re.sub(r"!\[[^\]]*\]\(([^)]+)\)", _repl, text)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned, imgs


def format_option_value(
    raw_val: str, md_path: Path, paper_id: str, copied_map: dict[str, str]
) -> tuple[str, bool]:
    """格式化单个选项；如含图片或非空白下划线则输出安全 HTML 并返回 is_html=True。"""
    val = raw_val.strip()
    has_img = "![" in val
    has_nonblank_ins = bool(
        re.search(r"<ins>(?!(?:&nbsp;|\s)+</ins>).+?</ins>", val, re.S)
    )
    if not has_img and not has_nonblank_ins:
        return clean_plain_text(val, keep_underline_brackets=False), False

    # 转安全 HTML：先将图片与 <ins> 占位，再转义其余文本
    tokens: list[tuple[str, str]] = []

    def _stash(html_snippet: str) -> str:
        key = f"@@TOK{len(tokens)}@@"
        tokens.append((key, html_snippet))
        return key

    work = val
    work = re.sub(r"<ins>(?:&nbsp;|\s)+</ins>", lambda _: _stash("　"), work)
    work = re.sub(
        r"<ins>(.*?)</ins>",
        lambda m: _stash(f"<u>{html_lib.escape(m.group(1))}</u>"),
        work,
        flags=re.S,
    )
    work = re.sub(
        r"!\[[^\]]*\]\(([^)]+)\)",
        lambda m: _stash(
            f'<img src="{copy_asset_image(md_path, m.group(1).strip(), paper_id, copied_map)}" alt="选项图" />'
        ),
        work,
    )
    work = work.replace("&nbsp;", " ")
    escaped = html_lib.escape(work)
    for key, snippet in tokens:
        escaped = escaped.replace(key, snippet)
    escaped = escaped.replace("\n", "<br />")
    return escaped.strip(), True


def inline_md_to_html(
    text: str, md_path: Path, paper_id: str, copied_map: dict[str, str]
) -> str:
    """将行内 Markdown（图片、<ins>、**加粗**）转为安全 HTML。"""
    tokens: list[tuple[str, str]] = []

    def _stash(snippet: str) -> str:
        key = f"@@ITOK{len(tokens)}@@"
        tokens.append((key, snippet))
        return key

    work = text
    work = re.sub(
        r"!\[[^\]]*\]\(([^)]+)\)",
        lambda m: _stash(
            f'<img src="{copy_asset_image(md_path, m.group(1).strip(), paper_id, copied_map)}" alt="资料图表" />'
        ),
        work,
    )
    work = re.sub(r"<ins>(?:&nbsp;|\s)+</ins>", "________", work)
    work = re.sub(
        r"<ins>(.*?)</ins>",
        lambda m: _stash(f"<u>{html_lib.escape(m.group(1))}</u>"),
        work,
        flags=re.S,
    )
    work = re.sub(
        r"\*\*(.+?)\*\*",
        lambda m: _stash(f"<strong>{html_lib.escape(m.group(1))}</strong>"),
        work,
    )
    work = work.replace("&nbsp;", " ")
    escaped = html_lib.escape(work)
    for key, snippet in tokens:
        escaped = escaped.replace(key, snippet)
    return escaped


def material_md_to_html(
    md_body: str, md_path: Path, paper_id: str, copied_map: dict[str, str]
) -> str:
    """将资料分析材料 Markdown（段落、表格、配图）转换为干净安全的 HTML。"""
    lines = md_body.replace("\r\n", "\n").splitlines()
    out: list[str] = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i].strip()
        if not line:
            i += 1
            continue

        # 独立图片行
        m_img = re.match(r"^!\[[^\]]*\]\(([^)]+)\)$", line)
        if m_img:
            url = copy_asset_image(md_path, m_img.group(1).strip(), paper_id, copied_map)
            out.append(f'<figure class="material-figure"><img src="{url}" alt="资料图表" /></figure>')
            i += 1
            continue

        # Markdown 表格块
        if line.startswith("|") and line.endswith("|") and i + 1 < n and re.match(r"^\|[\s:|\-]+\|$", lines[i + 1].strip()):
            header_cells = [c.strip() for c in line.strip("|").split("|")]
            i += 2  # 跳过表头和分隔线
            body_rows: list[list[str]] = []
            while i < n and lines[i].strip().startswith("|") and lines[i].strip().endswith("|"):
                body_rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1

            th_html = "".join(
                f"<th>{inline_md_to_html(c, md_path, paper_id, copied_map)}</th>"
                for c in header_cells
            )
            tr_list = []
            for row in body_rows:
                td_html = "".join(
                    f"<td>{inline_md_to_html(c, md_path, paper_id, copied_map)}</td>"
                    for c in row
                )
                tr_list.append(f"<tr>{td_html}</tr>")
            out.append(
                f'<table class="material-table"><thead><tr>{th_html}</tr></thead>'
                f'<tbody>{"".join(tr_list)}</tbody></table>'
            )
            continue

        # 普通段落
        para_lines = [line]
        i += 1
        while i < n:
            nxt = lines[i].strip()
            if not nxt:
                break
            if re.match(r"^!\[[^\]]*\]\(([^)]+)\)$", nxt):
                break
            if nxt.startswith("|") and nxt.endswith("|"):
                break
            para_lines.append(nxt)
            i += 1
        para_html = "<br />".join(
            inline_md_to_html(pl, md_path, paper_id, copied_map) for pl in para_lines
        )
        out.append(f"<p>{para_html}</p>")

    return "\n".join(out)


def classify_subtype(
    sec_id: str, kp: str, stem: str, opts: dict[str, str], has_img: bool
) -> str:
    kp = kp or ""
    if sec_id == "sec1":
        if any(w in kp for w in ("唯物", "哲学", "社会主义", "辩证", "马原")):
            return "马克思主义理论"
        if any(w in kp for w in ("经济", "生态", "文化", "社会", "政治建设")):
            return "政策与建设"
        return "时政与重要讲话"

    if sec_id == "sec2":
        if any(w in kp for w in ("法", "刑", "宪", "诉讼", "行政")):
            return "法律常识"
        if any(w in kp for w in ("政治", "党", "唯物", "重要", "会议", "文件", "建设", "哲学")):
            return "政治与党史"
        if any(w in kp for w in ("物理", "化学", "生物", "科技", "生活", "医学", "计算机")):
            return "科技与生活"
        if any(w in kp for w in ("历史", "文化", "文学", "艺术", "诗词", "成语")):
            return "人文与历史"
        if any(w in kp for w in ("地理", "经济", "金融", "宏观", "微观", "国情")):
            return "地理与经济"
        return "综合常识"

    if sec_id == "sec3":
        if any(
            w in kp
            for w in ("横线在开头", "横线在中间", "横线在结尾", "句子填空", "排序", "接语", "语句", "病句", "歧义", "标点", "修辞", "读音", "字形")
        ) or any(
            w in stem
            for w in ("排列顺序", "接下来最可能", "最恰当的一句", "没有语病", "有语病", "语序排列")
        ):
            return "语句表达"
        if any(
            w in kp
            for w in ("填空", "词的辨析", "对应关系", "语境", "实词", "成语", "虚词")
        ) or any(w in stem for w in ("填入画横线", "填入划横线", "________")):
            return "逻辑填空"
        return "片段阅读"

    if sec_id == "sec4":
        if any(w in kp for w in ("数列", "数字推理")) or re.match(
            r"^[\d\s，,、．.\-−/（）()？?]+$", stem.strip()
        ):
            return "数字推理"
        if any(w in kp for w in ("几何", "三角", "圆", "立体", "平面")):
            return "几何问题"
        if any(w in kp for w in ("概率", "排列", "组合")):
            return "排列组合与概率"
        if any(w in kp for w in ("行程", "追及", "相遇", "工程", "效率", "完工", "流水")):
            return "行程与工程"
        if any(w in kp for w in ("经济", "利润", "分段", "统筹", "最值", "浓度", "容斥", "集合")):
            return "经济与统筹"
        if any(
            w in kp
            for w in ("和差倍比", "年龄", "周期", "余数", "倍数", "约数", "方程", "不定方程", "鸡兔", "牛吃草", "星期", "日期", "植树")
        ):
            return "和差倍比与杂题"
        return "数学运算综合"

    if sec_id == "sec5":
        if any(
            w in kp
            for w in (
                "数量规律",
                "位置规律",
                "样式规律",
                "属性规律",
                "空间类",
                "特殊规律",
                "图形",
                "六面体",
                "截面",
                "三视图",
                "立体",
                "对称",
                "笔画",
                "封闭",
                "旋转",
                "翻转",
                "平移",
                "遍历",
                "一笔画",
                "黑白",
                "功能元素",
            )
        ):
            return "图形推理"
        if has_img or any(
            w in stem
            for w in (
                "填在问号处",
                "填入问号处",
                "呈现一定的规律性",
                "纸盒",
                "外表面展开图",
                "立体图形",
                "截面图",
                "正视图",
                "俯视图",
                "左视图",
                "分成两类",
            )
        ):
            return "图形推理"
        if any(
            w in kp
            for w in (
                "语义关系",
                "逻辑关系",
                "语法关系",
                "拆词",
                "类比",
                "对应关系",
                "包容关系",
                "并列关系",
                "近义",
                "反义",
                "比喻",
                "全同",
                "交叉",
                "种属",
                "组成",
            )
        ):
            return "类比推理"
        if ("：" in stem or ":" in stem) and len(stem) < 60 and all(
            ("：" in v or ":" in v) for v in opts.values()
        ):
            return "类比推理"
        if any(
            w in kp
            for w in ("单定义", "多定义", "方式目的", "主客体", "原因结果", "定义", "属+种差", "同构选项")
        ) or any(
            w in stem for w in ("根据上述定义", "符合上述定义", "属于上述定义", "不属于上述定义")
        ):
            return "定义判断"
        return "逻辑判断"

    if sec_id == "sec6":
        if "综合分析" in kp:
            return "综合分析"
        if any(w in kp for w in ("增长率", "增长量", "增速", "增幅", "间隔增长", "混合增长", "年均增长")):
            return "增长率与增长量"
        if "比重" in kp:
            return "比重问题"
        if any(w in kp for w in ("平均数", "倍数", "比值")):
            return "平均数与倍数"
        if any(w in kp for w in ("基期", "现期")):
            return "基期与现期"
        return "读数与计算"

    return "综合"


def compute_sections_weights_and_minutes(
    raw_sections: list[tuple[str, int, int]], total_minutes: int = 120
) -> list[dict]:
    """根据每套试卷实际模块与题量，标准化为总分 100、建议用时总和 120 分钟。"""
    counts = [(sid, start, end, end - start + 1) for sid, start, end in raw_sections]

    # 权重缩放至总分 100
    raw_score_sum = sum(cnt * CANONICAL_SECTIONS[sid]["baseWeight"] for sid, _, _, cnt in counts)
    scale = 100.0 / raw_score_sum if raw_score_sum > 0 else 1.0

    # 判断是否为 2025/2026 标准 6 模块 120 题布局
    is_std_6mod = (
        len(counts) == 6
        and [c[0] for c in counts] == ["sec1", "sec2", "sec3", "sec4", "sec5", "sec6"]
        and [c[3] for c in counts] == [20, 15, 30, 10, 30, 15]
    )

    if is_std_6mod:
        minutes_map = dict(RECOMMENDED_MINUTES_6MOD)
    else:
        raw_mins = [cnt * CANONICAL_SECTIONS[sid]["baseMinutesPerQ"] for sid, _, _, cnt in counts]
        raw_min_sum = sum(raw_mins)
        exact = [m * (total_minutes / raw_min_sum) for m in raw_mins]
        floors = [max(1, int(x)) for x in exact]
        diff = total_minutes - sum(floors)
        remainders = sorted(
            range(len(counts)), key=lambda idx: exact[idx] - floors[idx], reverse=True
        )
        idx_cursor = 0
        while diff > 0:
            floors[remainders[idx_cursor % len(counts)]] += 1
            diff -= 1
            idx_cursor += 1
        while diff < 0:
            for idx in reversed(remainders):
                if floors[idx] > 1 and diff < 0:
                    floors[idx] -= 1
                    diff += 1
        minutes_map = {counts[i][0]: floors[i] for i in range(len(counts))}

    result = []
    for idx, (sid, start, end, _cnt) in enumerate(counts):
        cname = CANONICAL_SECTIONS[sid]["name"]
        cn_idx = CN_NUMBERS[idx] if idx < len(CN_NUMBERS) else str(idx + 1)
        weight = (
            round(CANONICAL_SECTIONS[sid]["baseWeight"], 6)
            if is_std_6mod
            else round(CANONICAL_SECTIONS[sid]["baseWeight"] * scale, 6)
        )
        result.append(
            {
                "id": sid,
                "name": cname,
                "title": f"第{cn_idx}部分 {cname}",
                "start": start,
                "end": end,
                "weight": weight,
                "recommendedMinutes": minutes_map[sid],
            }
        )
    return result


def parse_details_block(
    det_text: str, md_path: Path, paper_id: str, copied_map: dict[str, str]
) -> dict:
    """解析行测/申论题目中的 <details> 答案、解析、考点。"""
    ans_match = re.search(
        r"\*\*参考答案[^\n]*\*\*\s*\n+(.*?)(?=\n+\*\*解析\*\*|\n+\*\*考点\*\*|\n+\*\*来源\*\*|\Z)",
        det_text,
        re.S,
    )
    raw_ref = ans_match.group(1).strip() if ans_match else ""

    ana_match = re.search(
        r"\*\*解析\*\*\s*\n+(.*?)(?=\n+\*\*考点\*\*|\n+\*\*来源\*\*|\Z)",
        det_text,
        re.S,
    )
    raw_ana = ana_match.group(1).strip() if ana_match else ""

    kp_match = re.search(r"\*\*考点\*\*[：:]\s*([^\n]+)", det_text)
    kp = kp_match.group(1).strip() if kp_match else ""

    ref_clean, ref_imgs = extract_and_copy_images(raw_ref, md_path, paper_id, copied_map)
    ana_clean, ana_imgs = extract_and_copy_images(raw_ana, md_path, paper_id, copied_map)

    return {
        "refText": clean_plain_text(ref_clean, keep_underline_brackets=False),
        "refImgs": ref_imgs,
        "analysis": clean_plain_text(ana_clean, keep_underline_brackets=False),
        "analysisImgs": ana_imgs,
        "knowledgePoint": kp,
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


def parse_xingce_md_questions_only(md_path: Path, paper_id: str) -> dict[int, dict]:
    """解析 2026 行测 MD 的逐题解析、考点，供富化精校 HTML 版 fj-2026-xingce。"""
    text = md_path.read_text(encoding="utf-8")
    copied_map: dict[str, str] = {}
    out: dict[int, dict] = {}
    parts = re.split(r"(?=^### 第 \d+ 题)", text, flags=re.M)[1:]
    for part in parts:
        m_num = re.match(r"^### 第 (\d+) 题\s*\n(.*)", part, re.S)
        if not m_num:
            continue
        qid = int(m_num.group(1))
        body = re.split(r"^## 材料 \d+", m_num.group(2), flags=re.M)[0]
        m_det = re.search(r"<details><summary>.*?</summary>(.*?)</details>", body, re.S)
        det = m_det.group(1).strip() if m_det else ""
        parsed = parse_details_block(det, md_path, paper_id, copied_map)
        out[qid] = parsed
    return out


def build_xingce_2026_curated() -> tuple[dict, dict]:
    """构建精校版 2026 福建行测真题（保留争议题与原高清图，并从 2026 MD 富化解析/考点/subType/materialId）。"""
    raw = extract_js_json(XINGCE_2026_HTML, "EXAM_DATA")
    default_answers = raw.get("defaultAnswers", "")
    paper_id = "fj-2026-xingce"
    md_enrich = parse_xingce_md_questions_only(XINGCE_2026_MD, paper_id) if XINGCE_2026_MD.exists() else {}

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
                "recommendedMinutes": RECOMMENDED_MINUTES_6MOD[sid],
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

    def find_mat_id(qid: int) -> str | None:
        for m in materials:
            if m["start"] <= qid <= m["end"]:
                return m["id"]
        return None

    questions = []
    for q in raw["questions"]:
        qid = int(q["id"])
        sec_id = find_section_id(qid, sections)
        ans = (q.get("answer") or "").strip().upper()
        if not ans and qid <= len(default_answers):
            ans = default_answers[qid - 1].upper()

        dispute_meta = DISPUTED_QUESTIONS_2026.get(qid)
        options = {k: str(q["options"][k]) for k in ("A", "B", "C", "D")}
        img = q.get("img") or ""
        imgs = [img] if img else []

        enr = md_enrich.get(qid, {})
        kp = enr.get("knowledgePoint", "")
        md_ana = enr.get("analysis", "")
        ana_imgs = enr.get("analysisImgs", [])

        if dispute_meta:
            analysis = dispute_meta["analysis"]
            if md_ana:
                analysis = f"{analysis}\n\n【参考解析】\n{md_ana}"
        else:
            analysis = md_ana

        sub_type = classify_subtype(sec_id, kp, q["stem"], options, bool(img))
        mat_id = find_mat_id(qid) if sec_id == "sec6" else None

        questions.append(
            {
                "id": qid,
                "sectionId": sec_id,
                "subType": sub_type,
                "knowledgePoint": kp,
                "materialId": mat_id,
                "stem": q["stem"],
                "options": options,
                "isHtmlOpts": bool(q.get("is_html_opts", False)),
                "img": img,
                "imgs": imgs,
                "answer": ans,
                "disputed": dispute_meta is not None,
                "altAnswers": list(dispute_meta["altAnswers"]) if dispute_meta else [],
                "analysis": analysis,
                "analysisImgs": ana_imgs,
            }
        )

    paper = {
        "id": paper_id,
        "title": "2026年福建省公务员录用考试《行政职业能力测验》真题（回忆版）",
        "shortTitle": "2026 福建行测",
        "subject": "xingce",
        "province": "福建",
        "year": 2026,
        "examType": "通用卷",
        "durationMinutes": 120,
        "totalScore": 100,
        "sections": sections,
        "materials": materials,
        "questions": questions,
    }

    img_cnt = sum(1 for q in questions if q["img"])
    disputed_cnt = sum(1 for q in questions if q["disputed"])
    meta = {
        "id": paper["id"],
        "title": paper["title"],
        "shortTitle": paper["shortTitle"],
        "subject": "xingce",
        "province": "福建",
        "year": 2026,
        "examType": "通用卷",
        "questionCount": len(questions),
        "durationMinutes": 120,
        "totalScore": 100,
        "file": f"data/papers/{paper_id}.json",
        "tags": [
            "2026联考",
            "通用卷",
            f"{len(questions)}题",
            f"含{img_cnt}图",
            f"标注{disputed_cnt}争议题",
        ],
        "sourceNote": "无损抽离自本地已校对2026福建省考行测回忆版真题（含3篇资料分析材料、9张高清配图、120题参考答案解析及争议题区间估分标注）",
    }
    return paper, meta


def parse_shenlun_md_tasks_only(md_path: Path, paper_id: str) -> dict[int, dict]:
    """解析 2026 申论 MD 的参考答案、解析与考点，供富化精校版 fj-2026-shenlun。"""
    text = md_path.read_text(encoding="utf-8")
    copied_map: dict[str, str] = {}
    task_sec = text[text.find("## 题目") :]
    tasks = re.split(r"(?=^### 第 \d+ 题)", task_sec, flags=re.M)[1:]
    out: dict[int, dict] = {}
    for t in tasks:
        m_num = re.match(r"^### 第 (\d+) 题", t)
        if not m_num:
            continue
        tid = int(m_num.group(1))
        m_det = re.search(r"<details><summary>.*?</summary>(.*?)</details>", t, re.S)
        det = m_det.group(1).strip() if m_det else ""
        out[tid] = parse_details_block(det, md_path, paper_id, copied_map)
    return out


def build_shenlun_2026_curated() -> tuple[dict, dict]:
    """构建精校版 2026 福建申论真题（保留 100 分制采分点清单，并补充参考答案与解析）。"""
    raw = extract_js_json(SHENLUN_2026_HTML, "SHENLUN_DATA")
    paper_id = "fj-2026-shenlun"
    md_enrich = parse_shenlun_md_tasks_only(SHENLUN_2026_MD, paper_id) if SHENLUN_2026_MD.exists() else {}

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
        rubric = SHENLUN_RUBRICS_2026[tid]
        rubric_sum = round(sum(item["score"] for item in rubric), 4)
        if abs(rubric_sum - float(t["score"])) > 1e-6:
            raise ValueError(
                f"申论第 {tid} 题采分点总分 {rubric_sum} != 题目满分 {t['score']}"
            )
        enr = md_enrich.get(tid, {})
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
                "referenceAnswer": enr.get("refText", ""),
                "analysis": enr.get("analysis", ""),
                "analysisImgs": enr.get("analysisImgs", []),
                "subType": enr.get("knowledgePoint", ""),
            }
        )

    paper = {
        "id": paper_id,
        "title": "2026年公务员多省联考《申论》真题（福建通用卷）",
        "shortTitle": "2026 福建申论",
        "subject": "shenlun",
        "province": "福建",
        "year": 2026,
        "examType": "通用卷",
        "durationMinutes": 150,
        "totalScore": 100,
        "materials": materials,
        "tasks": tasks,
    }

    meta = {
        "id": paper["id"],
        "title": paper["title"],
        "shortTitle": paper["shortTitle"],
        "subject": "shenlun",
        "province": "福建",
        "year": 2026,
        "examType": "通用卷",
        "questionCount": len(tasks),
        "durationMinutes": 150,
        "totalScore": 100,
        "file": f"data/papers/{paper_id}.json",
        "tags": [
            "2026联考",
            "通用卷",
            f"{len(materials)}材料{len(tasks)}大题",
            "含采分点核分",
        ],
        "sourceNote": "无损抽离自本地已校对2026福建省考申论通用卷（4篇给定材料、4道大题，配套15/20/25/40分制采分点清单与参考答案解析）",
    }
    return paper, meta


def parse_xingce_markdown(md_path: Path) -> tuple[dict, dict]:
    """解析历史年份行测 Markdown 试卷（2008–2025）。"""
    text = md_path.read_text(encoding="utf-8")
    fm = parse_frontmatter(text)
    year = int(fm.get("年份") or md_path.parent.name)
    exam_type = (
        md_path.stem.split("-", 1)[1].strip()
        if "-" in md_path.stem
        else (fm.get("卷型") or "统考")
    )
    paper_id = make_paper_id(year, "xingce", exam_type)
    short_title = make_short_title(year, "xingce", exam_type)

    h1_m = re.search(r"^# (.+)$", text, re.M)
    title = h1_m.group(1).strip() if h1_m else f"{year}年福建省公务员录用考试《行测》（{exam_type}）"

    # 解析概览表获取模块与题号范围
    ov_m = re.search(r"<!-- gwy:overview:start -->(.*?)<!-- gwy:overview:end -->", text, re.S)
    if not ov_m:
        raise ValueError(f"{md_path} 缺少概览表")
    rows = re.findall(
        r"^\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*(\d+)[–-](\d+)\s*\|", ov_m.group(1), re.M
    )
    raw_sections = [(map_section_id(name), int(s), int(e)) for name, _cnt, s, e in rows]
    sections = compute_sections_weights_and_minutes(raw_sections, total_minutes=120)

    copied_map: dict[str, str] = {}

    # 1) 解析资料分析材料块（注意：只绑定 sectionId == 'sec6' 的题目，防止 2010-联考918 末尾常识题被误吸）
    materials: list[dict] = []
    qid_to_mat_id: dict[int, str] = {}
    mat_blocks = re.split(r"(?=^## 材料 \d+)", text, flags=re.M)[1:]
    for idx, mb in enumerate(mat_blocks, start=1):
        m_head = re.match(r"^## (材料 \d+)\s*\n(.*)", mb, re.S)
        if not m_head:
            continue
        mat_label = m_head.group(1).strip()
        rest = m_head.group(2)
        first_q = re.search(r"^### 第 \d+ 题", rest, re.M)
        mat_md = rest[: first_q.start()].strip() if first_q else rest.strip()
        all_qids = [int(x) for x in re.findall(r"^### 第 (\d+) 题", rest, re.M)]
        sec6_qids = [q for q in all_qids if find_section_id(q, sections) == "sec6"]
        if not sec6_qids:
            continue
        mat_id = f"mat{idx}"
        for qid in sec6_qids:
            qid_to_mat_id[qid] = mat_id
        materials.append(
            {
                "id": mat_id,
                "start": min(sec6_qids),
                "end": max(sec6_qids),
                "title": f"资料分析{mat_label}",
                "html": material_md_to_html(mat_md, md_path, paper_id, copied_map),
            }
        )

    # 2) 解析全部题目
    questions: list[dict] = []
    parts = re.split(r"(?=^### 第 \d+ 题)", text, flags=re.M)[1:]
    for part in parts:
        m_num = re.match(r"^### 第 (\d+) 题\s*\n(.*)", part, re.S)
        if not m_num:
            continue
        qid = int(m_num.group(1))
        body = re.split(r"^## 材料 \d+", m_num.group(2), flags=re.M)[0]
        m_det = re.search(r"<details><summary>.*?</summary>(.*?)</details>", body, re.S)
        q_main = body[: m_det.start()].strip() if m_det else body.strip()
        det = m_det.group(1).strip() if m_det else ""

        opt_matches = list(re.finditer(r"(?m)^([A-D])\.\s*(.*)$", q_main))
        if len(opt_matches) != 4:
            raise ValueError(f"{md_path} Q{qid} 选项数异常: {len(opt_matches)}")

        raw_stem = q_main[: opt_matches[0].start()].strip()
        raw_opts: dict[str, str] = {}
        for i, om in enumerate(opt_matches):
            end_pos = opt_matches[i + 1].start() if i + 1 < 4 else len(q_main)
            raw_opts[om.group(1)] = q_main[om.start() + 2 : end_pos].strip()

        # 特殊兼容：题干内出现 A![](...)B![](...)C![](...)D![](...) 且选项仅为 A/B/C/D（如 2016 Q70）
        inline_abcd = re.search(
            r"A\s*(!\[[^\]]*\]\([^)]+\))\s*B\s*(!\[[^\]]*\]\([^)]+\))\s*C\s*(!\[[^\]]*\]\([^)]+\))\s*D\s*(!\[[^\]]*\]\([^)]+\))",
            raw_stem,
            re.S,
        )
        if inline_abcd and all(raw_opts[k].strip() == k for k in ("A", "B", "C", "D")):
            raw_opts = {
                "A": inline_abcd.group(1),
                "B": inline_abcd.group(2),
                "C": inline_abcd.group(3),
                "D": inline_abcd.group(4),
            }
            raw_stem = (raw_stem[: inline_abcd.start()] + raw_stem[inline_abcd.end() :]).strip()

        stem_no_img, stem_imgs = extract_and_copy_images(raw_stem, md_path, paper_id, copied_map)
        stem_clean = clean_plain_text(stem_no_img, keep_underline_brackets=True)
        if not stem_clean and stem_imgs:
            stem_clean = "请根据下图所示内容选择正确答案："

        options: dict[str, str] = {}
        is_html_opts = False
        for k in ("A", "B", "C", "D"):
            opt_val, opt_is_html = format_option_value(raw_opts[k], md_path, paper_id, copied_map)
            options[k] = opt_val
            if opt_is_html:
                is_html_opts = True

        parsed_det = parse_details_block(det, md_path, paper_id, copied_map)
        ans = parsed_det["refText"].strip().upper()
        if ans not in ("A", "B", "C", "D"):
            m_ans_letter = re.search(r"\b([A-D])\b", ans)
            ans = m_ans_letter.group(1) if m_ans_letter else ""

        sec_id = find_section_id(qid, sections)
        has_any_img = bool(stem_imgs) or any("<img " in v for v in options.values())
        sub_type = classify_subtype(sec_id, parsed_det["knowledgePoint"], stem_clean, options, has_any_img)
        mat_id = qid_to_mat_id.get(qid) if sec_id == "sec6" else None

        questions.append(
            {
                "id": qid,
                "sectionId": sec_id,
                "subType": sub_type,
                "knowledgePoint": parsed_det["knowledgePoint"],
                "materialId": mat_id,
                "stem": stem_clean,
                "options": options,
                "isHtmlOpts": is_html_opts,
                "img": stem_imgs[0] if stem_imgs else "",
                "imgs": stem_imgs,
                "answer": ans,
                "disputed": False,
                "altAnswers": [],
                "analysis": parsed_det["analysis"],
                "analysisImgs": parsed_det["analysisImgs"],
            }
        )

    questions.sort(key=lambda x: x["id"])

    paper = {
        "id": paper_id,
        "title": title,
        "shortTitle": short_title,
        "subject": "xingce",
        "province": "福建",
        "year": year,
        "examType": exam_type,
        "durationMinutes": 120,
        "totalScore": 100,
        "sections": sections,
        "materials": materials,
        "questions": questions,
    }

    img_cnt = len(copied_map)
    tags = [f"{year}真题", exam_type, f"{len(questions)}题"]
    if img_cnt > 0:
        tags.append(f"含{img_cnt}图")
    if len(sections) == 6:
        tags.append("含政治理论")

    meta = {
        "id": paper_id,
        "title": title,
        "shortTitle": short_title,
        "subject": "xingce",
        "province": "福建",
        "year": year,
        "examType": exam_type,
        "questionCount": len(questions),
        "durationMinutes": 120,
        "totalScore": 100,
        "file": f"data/papers/{paper_id}.json",
        "tags": tags,
        "sourceNote": f"提取自历年真题库 {year}/{md_path.name}（{len(sections)}大模块、{len(questions)}题、{len(materials)}篇资料分析材料，附参考答案与解析）",
    }
    return paper, meta


def extract_shenlun_word_limit(req_text: str, prompt_text: str) -> tuple[str, int, int]:
    """提取申论大题字数限制描述、minChars 与 maxChars。"""
    combined = f"{req_text}\n{prompt_text}"
    # 区间型：1000-1200字 / 1000～1200 / 400-500字
    m_range = re.search(
        r"(?:总?字数(?:在|控制在)?|篇幅)?\s*(\d{3,4})\s*[-–—~～至]\s*(\d{3,4})\s*字?",
        combined,
    )
    if m_range:
        lo, hi = int(m_range.group(1)), int(m_range.group(2))
        return f"{lo}-{hi}字", lo, hi

    # 上限型：不超过250字 / 300字以内 / 不超过800字
    m_max = re.search(r"(?:不超过|不多于|限制在|控制在)\s*(\d{2,4})\s*字", combined)
    if m_max:
        hi = int(m_max.group(1))
        return f"不超过{hi}字", 0, hi

    m_within = re.search(r"(\d{2,4})\s*字以内", combined)
    if m_within:
        hi = int(m_within.group(1))
        return f"{hi}字以内", 0, hi

    # 左右型：1000字左右 / 800字左右 / 1200字
    m_about = re.search(r"(\d{3,4})\s*字左右", combined)
    if m_about:
        hi = int(m_about.group(1))
        lo = int(hi * 0.8) if hi >= 800 else 0
        return f"{hi}字左右", lo, hi

    m_min = re.search(r"(?:不少于|不低于)\s*(\d{3,4})\s*字", combined)
    if m_min:
        lo = int(m_min.group(1))
        return f"不少于{lo}字", lo, max(lo + 200, 1200)

    m_plain = re.search(r"(\d{3,4})\s*字", combined)
    if m_plain:
        hi = int(m_plain.group(1))
        lo = int(hi * 0.8) if hi >= 800 else 0
        return f"约{hi}字", lo, hi

    return "按题目要求作答", 0, 0


def build_shenlun_task_title(tid: int, prompt: str, kp: str, score: int) -> str:
    if kp:
        kp_clean = kp.strip()
        if "作文" in kp_clean or score >= 35 and ("文章" in prompt or "自拟题目" in prompt):
            return "文章写作（大作文）"
        return kp_clean
    if "写一篇文章" in prompt or "自拟题目" in prompt:
        return "文章写作（大作文）"
    if any(w in prompt for w in ("发言", "讲话", "倡议", "宣传", "报道", "短评", "提纲", "汇报", "公开信", "调研报告")):
        return "应用文写作"
    if any(w in prompt for w in ("对策", "建议", "措施")):
        return "提出对策"
    if any(w in prompt for w in ("理解", "谈谈", "启示", "评析")):
        return "综合分析"
    return f"归纳概括（第{tid}题）"


def parse_shenlun_markdown(md_path: Path) -> tuple[dict, dict]:
    """解析历史年份申论 Markdown 试卷（2012–2025）。"""
    text = md_path.read_text(encoding="utf-8")
    fm = parse_frontmatter(text)
    year = int(fm.get("年份") or md_path.parent.name)
    exam_type = (
        md_path.stem.split("-", 1)[1].strip()
        if "-" in md_path.stem
        else (fm.get("卷型") or "统考")
    )
    paper_id = make_paper_id(year, "shenlun", exam_type)
    short_title = make_short_title(year, "shenlun", exam_type)

    h1_m = re.search(r"^# (.+)$", text, re.M)
    title = h1_m.group(1).strip() if h1_m else f"{year}年福建省公务员录用考试《申论》（{exam_type}）"

    copied_map: dict[str, str] = {}

    mat_start = text.find("## 给定材料")
    task_start = text.find("## 题目")
    if mat_start < 0 or task_start < 0:
        raise ValueError(f"{md_path} 缺少 给定材料 或 题目 区块")

    mat_sec = text[mat_start:task_start]
    task_sec = text[task_start:]

    # 解析给定材料
    materials: list[dict] = []
    mat_blocks = re.split(r"(?=^### 材料[^\n]*)", mat_sec, flags=re.M)[1:]
    for idx, mb in enumerate(mat_blocks, start=1):
        lines = mb.splitlines()
        m_title_raw = re.sub(r"^###\s*", "", lines[0]).strip()
        body_raw = "\n".join(lines[1:]).strip()
        body_no_img, _mat_imgs = extract_and_copy_images(body_raw, md_path, paper_id, copied_map)
        body_clean = clean_plain_text(body_no_img, keep_underline_brackets=False)
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", body_clean) if p.strip()]
        materials.append(
            {
                "id": f"m{idx}",
                "title": f"给定资料 {idx}" if m_title_raw.startswith("材料") else m_title_raw,
                "paragraphs": paragraphs,
            }
        )

    # 解析大题
    tasks: list[dict] = []
    task_blocks = re.split(r"(?=^### 第 \d+ 题)", task_sec, flags=re.M)[1:]
    for tb in task_blocks:
        m_num = re.match(r"^### 第 (\d+) 题\s*\n(.*)", tb, re.S)
        if not m_num:
            continue
        tid = int(m_num.group(1))
        rest = m_num.group(2)
        m_det = re.search(r"<details><summary>.*?</summary>(.*?)</details>", rest, re.S)
        head = rest[: m_det.start()].strip() if m_det else rest.strip()
        det = m_det.group(1).strip() if m_det else ""

        # 提取关联材料与作答要求
        m_mat_hint = re.search(r"^关联材料[：:]\s*(.+)$", head, re.M)
        mat_hint_raw = m_mat_hint.group(1).strip() if m_mat_hint else ""
        if mat_hint_raw:
            mat_refs = re.findall(r"材料\s*\d+", mat_hint_raw)
            if len(mat_refs) >= len(materials) and len(materials) > 1:
                material_hint = "全部给定资料"
            else:
                material_hint = mat_hint_raw.replace("材料 ", "给定资料")
        else:
            material_hint = "给定资料"

        m_req_start = re.search(r"^作答要求[：:]\s*", head, re.M)
        if m_req_start:
            req_block = head[m_req_start.end() :].strip()
            prompt_block = head[: m_req_start.start()].strip()
        else:
            req_block = ""
            prompt_block = head

        # 从 prompt_block 中去除“关联材料”行
        prompt_block = re.sub(r"^关联材料[：:].*$", "", prompt_block, flags=re.M).strip()
        # 去掉 Markdown 外层加粗 **...**
        prompt_clean = re.sub(r"^\*\*(.+)\*\*$", r"\1", prompt_block, flags=re.S).strip()
        prompt_clean = clean_plain_text(prompt_clean, keep_underline_brackets=False)

        # 提取分数
        m_score = re.search(r"[（(](\d+)\s*分[）)]", prompt_clean)
        if not m_score:
            m_score = re.search(r"[（(](\d+)\s*分[）)]", head)
        score = int(m_score.group(1)) if m_score else 25

        # 拆解作答要求为数组
        requirements: list[str] = []
        if req_block:
            for line in req_block.splitlines():
                ln = line.strip()
                if not ln:
                    continue
                ln = re.sub(r"^[（(]\d+[）)]\s*", "", ln).rstrip("；;。")
                if ln:
                    requirements.append(ln)

        limit_text, min_chars, max_chars = extract_shenlun_word_limit(req_block, prompt_clean)
        parsed_det = parse_details_block(det, md_path, paper_id, copied_map)
        kp = parsed_det["knowledgePoint"]
        label = f"第{CN_NUMBERS[tid - 1]}题" if tid <= len(CN_NUMBERS) else f"第{tid}题"
        task_title = build_shenlun_task_title(tid, prompt_clean, kp, score)

        tasks.append(
            {
                "id": tid,
                "label": label,
                "title": task_title,
                "score": score,
                "limitText": limit_text,
                "minChars": min_chars,
                "maxChars": max_chars,
                "materialHint": material_hint,
                "prompt": prompt_clean,
                "requirements": requirements,
                "rubric": [],
                "referenceAnswer": parsed_det["refText"],
                "analysis": parsed_det["analysis"],
                "analysisImgs": parsed_det["analysisImgs"],
                "subType": kp,
            }
        )

    paper = {
        "id": paper_id,
        "title": title,
        "shortTitle": short_title,
        "subject": "shenlun",
        "province": "福建",
        "year": year,
        "examType": exam_type,
        "durationMinutes": 150,
        "totalScore": 100,
        "materials": materials,
        "tasks": tasks,
    }

    score_pattern = "/".join(str(t["score"]) for t in tasks)
    meta = {
        "id": paper_id,
        "title": title,
        "shortTitle": short_title,
        "subject": "shenlun",
        "province": "福建",
        "year": year,
        "examType": exam_type,
        "questionCount": len(tasks),
        "durationMinutes": 150,
        "totalScore": 100,
        "file": f"data/papers/{paper_id}.json",
        "tags": [
            f"{year}真题",
            exam_type,
            f"{len(materials)}材料{len(tasks)}大题",
            "含参考答案",
        ],
        "sourceNote": f"提取自历年真题库 {year}/{md_path.name}（{len(materials)}篇给定材料、{len(tasks)}道大题，分值 {score_pattern}，附参考答案与解析）",
    }
    return paper, meta


def build_question_banks(xingce_papers: list[dict]) -> dict:
    """汇总全部 25 套福建行测真题，生成按六大模块切分的跨年份专项题库。"""
    OUT_BANKS_DIR.mkdir(parents=True, exist_ok=True)
    # 清理旧 bank 文件
    for old in OUT_BANKS_DIR.glob("*.json"):
        old.unlink()

    # 按年份降序、ID 升序排列试卷，保证题库默认从最新年份开始
    sorted_papers = sorted(xingce_papers, key=lambda p: (-p["year"], p["id"]))

    bank_questions: dict[str, list[dict]] = {f"sec{i}": [] for i in range(1, 7)}
    bank_materials: dict[str, dict[str, dict]] = {f"sec{i}": {} for i in range(1, 7)}

    for paper in sorted_papers:
        pid = paper["id"]
        local_mats = {m["id"]: m for m in paper.get("materials", [])}

        for q in paper["questions"]:
            sec_id = q["sectionId"]
            sec_name = CANONICAL_SECTIONS[sec_id]["name"]
            uid = f"{pid}__q{q['id']}"

            global_mat_id = None
            if q.get("materialId") and q["materialId"] in local_mats:
                local_m = local_mats[q["materialId"]]
                global_mat_id = f"{pid}__{local_m['id']}"
                if global_mat_id not in bank_materials[sec_id]:
                    bank_materials[sec_id][global_mat_id] = {
                        "id": global_mat_id,
                        "title": local_m["title"],
                        "html": local_m["html"],
                        "sourcePaperId": pid,
                        "sourcePaperTitle": paper["title"],
                        "sourceShortTitle": paper["shortTitle"],
                        "year": paper["year"],
                        "examType": paper["examType"],
                    }

            bank_questions[sec_id].append(
                {
                    "uid": uid,
                    "sourcePaperId": pid,
                    "sourcePaperTitle": paper["title"],
                    "sourceShortTitle": paper["shortTitle"],
                    "year": paper["year"],
                    "examType": paper["examType"],
                    "sourceQid": q["id"],
                    "sectionId": sec_id,
                    "sectionName": sec_name,
                    "subType": q.get("subType", ""),
                    "knowledgePoint": q.get("knowledgePoint", ""),
                    "stem": q["stem"],
                    "options": q["options"],
                    "isHtmlOpts": bool(q.get("isHtmlOpts", False)),
                    "img": q.get("img", ""),
                    "imgs": list(q.get("imgs", [])),
                    "answer": q["answer"],
                    "analysis": q.get("analysis", ""),
                    "analysisImgs": list(q.get("analysisImgs", [])),
                    "disputed": bool(q.get("disputed", False)),
                    "altAnswers": list(q.get("altAnswers", [])),
                    "materialId": global_mat_id,
                }
            )

    modules_meta = []
    all_years: set[int] = set()
    grand_total = 0

    for i in range(1, 7):
        sec_id = f"sec{i}"
        sec_name = CANONICAL_SECTIONS[sec_id]["name"]
        qs = bank_questions[sec_id]
        mats = bank_materials[sec_id]
        years = sorted({q["year"] for q in qs}, reverse=True)
        all_years.update(years)
        grand_total += len(qs)

        st_counter = Counter(q["subType"] for q in qs if q.get("subType"))
        sub_types = [{"name": name, "count": cnt} for name, cnt in st_counter.most_common()]
        year_range = [min(years), max(years)] if years else [2026, 2026]

        bank_payload = {
            "version": "1.0",
            "id": sec_id,
            "name": sec_name,
            "totalQuestions": len(qs),
            "yearRange": year_range,
            "years": years,
            "subTypes": sub_types,
            "materials": mats,
            "questions": qs,
        }
        (OUT_BANKS_DIR / f"{sec_id}.json").write_text(
            json.dumps(bank_payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

        modules_meta.append(
            {
                "id": sec_id,
                "name": sec_name,
                "file": f"data/banks/{sec_id}.json",
                "totalQuestions": len(qs),
                "yearRange": year_range,
                "years": years,
                "subTypes": sub_types,
                "materialGroupCount": len(mats),
            }
        )

    bank_index = {
        "version": "1.0",
        "totalQuestions": grand_total,
        "yearRange": [min(all_years), max(all_years)] if all_years else [2008, 2026],
        "modules": modules_meta,
    }
    (OUT_BANKS_DIR / "index.json").write_text(
        json.dumps(bank_index, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return bank_index


def main() -> None:
    OUT_PAPERS_DIR.mkdir(parents=True, exist_ok=True)
    # 清理旧生成的试卷与资源（确保无陈旧残留）
    for old_json in OUT_PAPERS_DIR.glob("*.json"):
        old_json.unlink()
    if OUT_ASSETS_DIR.exists():
        shutil.rmtree(OUT_ASSETS_DIR)
    OUT_ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    papers_by_id: dict[str, dict] = {}
    metas: list[dict] = []
    xingce_papers: list[dict] = []

    # 1) 2026 精校版（HTML 为主 + MD 富化解析/考点/参考答案）
    xc26, xc26_meta = build_xingce_2026_curated()
    sl26, sl26_meta = build_shenlun_2026_curated()
    for paper, meta in ((xc26, xc26_meta), (sl26, sl26_meta)):
        papers_by_id[paper["id"]] = paper
        metas.append(meta)
    xingce_papers.append(xc26)

    # 2) 2008–2025 全部 48 套历年真题 Markdown
    md_files = sorted(
        p for p in HISTORY_DIR.rglob("*.md") if p.name != "README.md"
    )
    for md_path in md_files:
        if md_path.parent.name == "2026":
            continue
        if "行测" in md_path.name:
            paper, meta = parse_xingce_markdown(md_path)
            xingce_papers.append(paper)
        elif "申论" in md_path.name:
            paper, meta = parse_shenlun_markdown(md_path)
        else:
            raise ValueError(f"无法识别科目的文件: {md_path}")

        if paper["id"] in papers_by_id:
            raise ValueError(f"试卷 ID 冲突: {paper['id']} ({md_path})")
        papers_by_id[paper["id"]] = paper
        metas.append(meta)

    # 3) 排序：年份降序；同一年内行测优先于申论；再按卷型顺序
    metas.sort(
        key=lambda m: (
            -m["year"],
            0 if m["subject"] == "xingce" else 1,
            EXAM_TYPE_ORDER.get(m["examType"], 99),
            m["id"],
        )
    )

    # 4) 写出所有 50 套试卷 JSON 与总索引
    for meta in metas:
        pid = meta["id"]
        paper = papers_by_id[pid]
        out_path = OUT_PAPERS_DIR / f"{pid}.json"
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

    index_payload = {"version": "1.0", "papers": metas}
    (OUT_PAPERS_DIR / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # 5) 构建跨年份六大模块行测专项题库
    bank_index = build_question_banks(xingce_papers)

    xc_cnt = sum(1 for m in metas if m["subject"] == "xingce")
    sl_cnt = sum(1 for m in metas if m["subject"] == "shenlun")
    asset_files = list(OUT_ASSETS_DIR.rglob("*"))
    asset_img_cnt = sum(1 for f in asset_files if f.is_file())
    print(
        f"[build_papers] OK: {len(metas)} papers (xingce={xc_cnt}, shenlun={sl_cnt}), "
        f"bank_total={bank_index['totalQuestions']}q across 6 modules, "
        f"copied_assets={asset_img_cnt} files"
    )


if __name__ == "__main__":
    main()
