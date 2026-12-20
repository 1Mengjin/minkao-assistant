# 题库与福建考情数据 Schema 规范及解析校验契约

> 文档定位：面向数据工程（`data-eng`）、核心引擎（`core-dev`）、前端界面（`ui-dev`）及质量验收（`verifier`）的**单一事实数据源契约（Single Source of Truth）**。  
> 核心目标：实现「**题库与界面彻底分离**」，让内置静态试卷包、未来新增年份真题包、以及用户自行导入的自定义试卷共用同一套 JSON Schema。

---

## 1. 数据目录结构与加载机制

```text
app/public/data/
├── papers/
│   ├── index.json               # 内置试卷总索引（50套：2008–2026，25行测 + 25申论）
│   ├── fj-2026-xingce.json      # 2026 福建行测粉笔精校完整版（120题 + 9带图题 + 逐项解析，唯一权威同源）
│   ├── fj-2026-shenlun.json     # 2026 精校申论真题（4材料 + 4大题 + 采分点 + 参考答案）
│   ├── fj-2008..2025-*.json     # 2008–2025 福建省考历年真题（48套）
│   └── assets/<paper-id>/       # 本地化静态配图资产（JSON 内仅存相对路径，杜绝体积膨胀）
├── banks/
│   ├── index.json               # 跨年份行测题型专项题库总索引（3,024题，覆盖6大模块）
│   └── sec1.json .. sec6.json   # 六大模块分库（sec6 含全局唯一 materialId 与 materials 字典）
└── fujian/
    ├── kaoqing.json             # 福建真实考情、地市分位统计与岗位数据库（建议 ≤ 800KB）
    └── exam_trends.json         # 福建命题与考点频次聚合包（7模块 × 3窗口，紧凑 JSON 约 270KB / gzip 16KB）
```

- **内置题库（只读）**：通过相对路径 `./data/papers/index.json` 按需拉取，进入某套卷时再加载对应 `paper.file`（支持 PWA 离线缓存）。
- **用户导入题库（读写）**：经 `parser.js` 解析、用户校对并通过 `validatePaper()` 后，以**完全相同的行测/申论 Schema** 存入 `IndexedDB` 的 `customPapers` 表，并额外附加 `sourceType: "custom"` 与 `createdAt` 元数据。

---

## 2. `papers/index.json` 字段契约

### 2.1 字段定义

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `version` | `string` | 是 | Schema 版本号，当前固定 `"1.0"` |
| `papers` | `PaperMeta[]` | 是 | 内置试卷元数据列表 |
| `papers[].id` | `string` | 是 | 全局唯一 ID（kebab-case，如 `"fj-2026-xingce"`） |
| `papers[].title` | `string` | 是 | 完整试卷名称 |
| `papers[].shortTitle` | `string` | 是 | 紧凑展示名（≤ 14 字，用于答题顶栏和移动端卡片） |
| `papers[].subject` | `"xingce" \| "shenlun"` | 是 | 科目枚举 |
| `papers[].province` | `string` | 是 | 所属省份/考区（如 `"福建"`、`"国考"`） |
| `papers[].year` | `number` | 是 | 年份（如 `2026`） |
| `papers[].examType` | `string` | 否 | 卷别（如 `"通用卷"`、`"乡镇卷"`、`"A卷"`） |
| `papers[].questionCount` | `number` | 是 | 行测为小题总数（如 `120`），申论为大题数（如 `4`） |
| `papers[].durationMinutes` | `number` | 是 | 标准考试时长（行测 `120`，申论 `150`） |
| `papers[].totalScore` | `number` | 是 | 卷面满分（通常 `100`） |
| `papers[].file` | `string` | 是 | 相对 `public/` 的文件路径（如 `"data/papers/fj-2026-xingce.json"`） |
| `papers[].tags` | `string[]` | 否 | 展示标签（如 `["2026真题", "含9张配图", "120题完整"]`） |
| `papers[].sourceNote` | `string` | 否 | 题目来源与核校口径说明 |

### 2.2 标准示例

```json
{
  "version": "1.0",
  "papers": [
    {
      "id": "fj-2026-xingce",
      "title": "2026年福建省公务员录用考试《行政职业能力测验》",
      "shortTitle": "2026 福建行测",
      "subject": "xingce",
      "province": "福建",
      "year": 2026,
      "examType": "通用卷",
      "questionCount": 120,
      "durationMinutes": 120,
      "totalScore": 100,
      "file": "data/papers/fj-2026-xingce.json",
      "tags": ["2026真题", "120题", "含9张配图"],
      "sourceNote": "网友回忆版整理核校，少数争议题已标注估分区间"
    }
  ]
}
```

---

## 3. 行测试卷 `xingce.json` 字段契约

### 3.1 顶层结构

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | 是 | 试卷唯一标识 |
| `title` | `string` | 是 | 完整试卷标题 |
| `subject` | `"xingce"` | 是 | 固定 `"xingce"` |
| `province` | `string` | 否 | 考区，默认 `"通用"` |
| `year` | `number` | 否 | 年份 |
| `durationMinutes` | `number` | 是 | 考试时长（分钟），默认 `120` |
| `totalScore` | `number` | 是 | 满分，默认 `100` |
| `sections` | `XingceSection[]` | 是 | 模块分区定义 |
| `materials` | `XingceMaterial[]` | 否 | 资料分析/一拖五共用材料，无则 `[]` |
| `questions` | `XingceQuestion[]` | 是 | 题目明细数组（按 `id` 升序） |

### 3.2 `sections[]` 与福建行测默认六模块配置（`DEFAULT_FJ_SECTIONS`）

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | 是 | 模块唯一键（`sec1`–`sec6`） |
| `name` | `string` | 是 | 短名称（用于图表与标签） |
| `title` | `string` | 否 | 完整模块标题（如 `"第一部分 政治理论"`） |
| `start` / `end` | `number` | 是 | 覆盖起止题号（闭区间，互不重叠） |
| `weight` | `number` | 是 | 单题参考权重分值（所有题权重之和约等于 `totalScore`） |
| `recommendedMinutes` | `number` | 是 | 实战建议耗时（分钟），用于交卷后判定模块超时红线 |

**2026 福建省考行测标准六模块参数（120 题 / 100 分 / 120 分钟）**：

| `id` | `name` | 题号范围 | 题量 | 单题权重 `weight` | 模块总分 | `recommendedMinutes` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `sec1` | 政治理论 | 1–20 | 20 | `0.7` | 14.0 | 12 分钟 |
| `sec2` | 常识判断 | 21–35 | 15 | `0.6` | 9.0 | 10 分钟 |
| `sec3` | 言语理解 | 36–65 | 30 | `0.8` | 24.0 | 32 分钟 |
| `sec4` | 数量关系 | 66–75 | 10 | `1.0` | 10.0 | 12 分钟 |
| `sec5` | 判断推理 | 76–105 | 30 | `0.9` | 27.0 | 32 分钟 |
| `sec6` | 资料分析 | 106–120 | 15 | `1.067` | 16.0 | 22 分钟 |
| **合计** | — | **1–120** | **120** | — | **≈100.0** | **120 分钟** |

### 3.3 `materials[]` 与 `questions[]` 契约

**`materials[]`（资料分析等题组材料）**：
- `id` (`string`, 必填)：如 `"mat-1"`
- `start` / `end` (`number`, 必填)：绑定题号闭区间（如 `106`–`110`）
- `title` (`string`, 必填)：如 `"资料分析材料一"`
- `html` (`string`, 必填)：允许含安全排版子集（`<p>`, `<table>`, `<thead>`, `<tbody>`, `<tr>`, `<th>`, `<td>`, `<strong>`, `<br>`, `<sup>`, `<sub>`, `<img>`），**严禁 `<script>` / `on*` 事件属性**。

**`questions[]`（单题）**：
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` | `number` | 是 | 题号（正整数，如 `1`..`120`，卷内唯一） |
| `sectionId` | `string` | 是 | 归属标准模块 `sec1`–`sec6`（2008–2024 无政治理论时仅含 `sec2`–`sec6`） |
| `subType` | `string` | 否 | 归一化二级题型（如判断推理分 `图形推理`/`定义判断`/`类比推理`/`逻辑判断`，言语分 `逻辑填空`/`片段阅读`/`语句表达`） |
| `knowledgePoint` | `string` | 否 | 原始细粒度考点（来自真题 `**考点**`），无则 `""` |
| `materialId` | `string \| null` | 否 | 资料分析题目绑定的 `materials[].id`（如 `"mat1"`），非资料分析为 `null` |
| `stem` | `string` | 是 | 题干纯文本（填空横线统一为 `________`，下划线重点词为 `【词】`，无裸露 HTML） |
| `options` | `{ A: string, B: string, C: string, D: string }` | 是 | 四个标准选项文本/HTML |
| `isHtmlOpts` | `boolean` | 否 | 选项是否含 HTML（如分数/上下标/内联 `<img src="./data/papers/assets/...">`），默认 `false` |
| `img` | `string \| null` | 否 | 题干首张配图（相对路径 `./data/papers/assets/<paper-id>/<file>` 或 2026 精校 Data URI），无图则为 `""` |
| `imgs` | `string[]` | 否 | 题干全部配图路径数组（支持多图题干），无图则为 `[]` |
| `answer` | `"A" \| "B" \| "C" \| "D" \| ""` | 是 | 参考答案；导入试卷未附答案时允许 `""`（触发校验 `warning`） |
| `disputed` | `boolean` | 否 | 是否回忆版常见争议题，默认 `false` |
| `altAnswers` | `string[]` | 否 | 争议题备选合理答案（如 `["A", "C"]`），用于计算估分区间 `[minScore, maxScore]` |
| `analysis` | `string` | 否 | 纯文本解析说明，无则 `""` |
| `analysisImgs` | `string[]` | 否 | 解析配图相对路径数组（`./data/papers/assets/...`），无则 `[]` |

---

## 4. 申论试卷 `shenlun.json` 字段契约

### 4.1 结构定义

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` / `title` / `subject` | `string` | 是 | `subject` 固定为 `"shenlun"` |
| `province` / `year` | `string` / `number` | 否 | 省份与年份 |
| `durationMinutes` | `number` | 是 | 默认 `150` 分钟 |
| `totalScore` | `number` | 是 | 默认 `100` 分 |
| `materials` | `ShenlunMaterial[]` | 是 | 给定材料列表：`{ id, title, paragraphs: string[] }` |
| `tasks` | `ShenlunTask[]` | 是 | 作答大题列表 |

**`tasks[]` 明细字段**：
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` | `string \| number` | 是 | 题目标识（如 `"t1"` 或 `1`） |
| `label` | `string` | 是 | 简短标签（如 `"第一题"`） |
| `title` | `string` | 是 | 题型概括标题（如 `"概括工作成效"`、`"文章写作"`） |
| `score` | `number` | 是 | 该大题满分（2026 福建四题分别为 `15` / `20` / `25` / `40`） |
| `limitText` | `string` | 是 | 原卷字数描述（如 `"不超过250字"`、`"1000-1200字"`） |
| `minChars` | `number` | 否 | 建议最小字数（小题可设 `0`，大作文如 `1000`） |
| `maxChars` | `number` | 是 | 字数红线上限（用于底部字数进度条与超字警示） |
| `materialHint` | `string` | 否 | 对应给定材料提示（如 `"给定资料1"`、`"全部给定资料"`） |
| `prompt` | `string` | 是 | 完整题干 |
| `requirements` | `string[]` | 否 | 作答具体要求列表（如 `["全面、准确、有条理", "不超过250字"]`） |
| `rubric` | `RubricItem[]` | 是 | 结构化采分点清单：`[{ id, point, keywords, score }]`（2026 精校卷完整内置；历年真题无结构化采分点时允许 `[]`） |
| `referenceAnswer` | `string` | 否 | 参考答案全文（历年与 2026 申论均配备），无则 `""` |
| `analysis` | `string` | 否 | 审题与答案说明解析，无则 `""` |
| `analysisImgs` | `string[]` | 否 | 解析思维导图/采分图相对路径数组（`./data/papers/assets/...`），无则 `[]` |
| `subType` | `string` | 否 | 申论题型标签（如 `"原因类"`、`"提出对策类"`、`"作文题"`） |

### 4.2 申论强校验不变量（验收必查）

1. 当某道大题配置了非空 `rubric` 时，采分点分值之和**严格等于该题满分**：`sum(task.rubric.map(r => r.score)) === task.score`（允许浮点误差 `< 0.01`）。历年真题允许 `rubric: []` 并配合 `referenceAnswer`、`analysis` 与自评/BYOK AI 批改使用。
2. 全卷大题数支持 **3 题或 4 题**，大题分值之和严格等于 `totalScore`（`100`）。
3. 每条采分点至少包含 1 个源自材料的 `keywords` 规范词，以同时支撑前端**离线关键词高亮核分**与 **BYOK AI 结构化批改**。

---

## 4B. 跨年份行测题型专项题库 `banks/` 字段契约

为支持跨 2008–2026 全部 25 套福建行测真题（共 3,024 题）按**模块 + 细分题型 + 年份区间 + 乱序随机**组卷刷题，数据流水线生成 `app/public/data/banks/index.json` 与 `sec1.json`–`sec6.json`：

### 4B.1 `banks/index.json`
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `version` | `string` | 是 | 固定 `"1.0"` |
| `totalQuestions` | `number` | 是 | 六大模块总题量（当前 `3024`） |
| `yearRange` | `[number, number]` | 是 | `[minYear, maxYear]`（`[2008, 2026]`） |
| `modules` | `BankModuleMeta[]` | 是 | `sec1`–`sec6` 元数据：`{ id, name, file, totalQuestions, yearRange, years, subTypes: [{ name, count }], materialGroupCount }` |

### 4B.2 `banks/sec1.json` .. `banks/sec6.json`
- 顶层：`{ version, id, name, totalQuestions, yearRange, years, subTypes, materials, questions }`
- `questions[]` 每题包含：
  - 全局唯一键 `uid` (`"${sourcePaperId}__q${sourceQid}"`)
  - 溯源元数据：`sourcePaperId`, `sourcePaperTitle`, `sourceShortTitle`, `year`, `examType`, `sourceQid`, `sectionId`, `sectionName`, `subType`, `knowledgePoint`
  - 完整题目字段：`stem`, `options`, `isHtmlOpts`, `img`, `imgs`, `answer`, `analysis`, `analysisImgs`, `disputed`, `altAnswers`, `materialId`
- **资料分析整组乱序保障（`sec6.json`）**：
  - 每道资料分析题的 `materialId` 统一加试卷前缀 `"${sourcePaperId}__${localMatId}"`（杜绝跨年 ID 冲突）。
  - `sec6.json` 的 `materials` 为以该全局 `materialId` 为键的字典：`Record<string, { id, title, html, sourcePaperId, sourcePaperTitle, sourceShortTitle, year, examType }>`。前端乱序引擎按 `materialId` 整组打乱材料顺序并重编展示题号 `1..N`。

---

## 5. 福建考情数据库 `fujian/kaoqing.json` 字段契约

### 5.1 结构定义与诚实口径原则

| 顶层字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `updatedAt` | `string` | 是 | 数据更新日期（`YYYY-MM-DD`） |
| `scoreRule` | `object` | 是 | `{ note: string, moduleWeights: [{ id, name, count, weight, gainPerQ, difficulty }] }` |
| `cityStats` | `CityStat[]` | 是 | 福建各地市（及省直）进面分分位统计 |
| `scoreDistribution` | `ScoreBucket[]` | 是 | 全省进面分直方分布桶：`[{ min, max, label, count, pct }]` |
| `positions` | `Position[]` | 是 | 真实清洗后的可筛选岗位列表 |

**`cityStats[]` 字段**：
`city`（地市名，不能为空）、`avgEntryScore`、`medianEntryScore`、`p25`、`p75`、`minEntryScore`、`maxEntryScore`（均为 200 分制合法有限数值，严禁 `NaN`/`null`）、`positionCount`、`avgCompetition`、`dataNote`（标明统计口径与样本来源）。

**`positions[]` 字段**：
| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :---: | :--- |
| `id` | `string` | 是 | 岗位唯一编码 |
| `year` | `number` | 是 | 招录年份（如 `2026`） |
| `city` / `county` | `string` | 是 | 地市 / 区县（省直可填 `"省直"`） |
| `department` / `jobTitle` | `string` | 是 | 招录单位 / 职位名称 |
| `category` | `string` | 是 | 如 `"省考通用"`、`"省考乡镇"`、`"省考行政执法"`、`"事业单位"` 等 |
| `recruitCount` | `number` | 是 | 招录人数（`>= 1`） |
| `major` / `education` | `string` | 是 | 专业要求 / 学历门槛 |
| `freshGradOnly` | `boolean` | 是 | 是否限应届生 |
| `politicalStatus` | `string` | 否 | 政治面貌要求（默认 `"不限"`） |
| `entryScore` | `number` | 是 | 进面参考分（统一 200 分制：行测 + 申论） |
| `entryScoreEstimated` | `boolean` | 是 | **诚实红线字段**：来自官方/实测进面记录标 `false`；由同地市/同层级分位估算的必须标 `true` |
| `applicants` / `competitionRatio` | `number \| null` | 否 | 报名人数 / 报录比（缺失时填 `null`，不编造 `0`） |
| `source` | `string` | 是 | 明确数据出处（若估算，需注明估算依据） |
| `tags` | `string[]` | 否 | 快捷检索标签（如 `["不限专业", "省直", "免基层经历"]`） |

### 5.2 考情分析与分级统一口径（供 `analytics.js` 与 `ui-dev` 共守）

- **双口径换算**：200 分制 `total200 = xingceScore + shenlunScore`；100 分制 `score100 = total200 / 2`（前端滑块与输入框双向实时联动）。
- **岗位状态分级（按 200 分制分差 `delta = userScore200 - position.entryScore`）**：
  - `safe`（稳妥）：`delta >= 3.0`
  - `sprint`（冲刺）：`-3.0 <= delta < 3.0`
  - `gap`（需提分）：`delta < -3.0`
- **提分换算建议**：当 `delta < 0`（或接近临界），计算差值 `gap = Math.abs(delta)`，按 `scoreRule.moduleWeights` 中「提分性价比优先（资料分析 `1.07分/题` → 判断推理 `0.9分/题` → 言语理解 `0.8分/题`）」换算出整数题数建议（如 `Math.ceil(gap / 1.07)` 题）。
- **体积红线**：`kaoqing.json` 建议控制在 **`<= 800 KB`**（通过精简冗余长文本或筛选高价值代表岗位实现），保障手机端弱网与首次打开秒级响应。

### 5.3 福建命题与考点频次聚合包（`data/fujian/exam_trends.json`）

由 `scripts/build_papers.py` 的 `build_exam_trends()` 基于全部 50 套历年真题（25 行测 + 25 申论）构建，供福建考情页二级 Tab「命题与考频」按需加载（严格 JSON，禁用 `NaN`/`Infinity`）：

- **顶层结构**：
  - `version`（固定 `"1.0"`）、`generatedAt`（ISO-8601 时间戳）
  - `meta`：`{ xingcePaperCount, shenlunPaperCount, xingceQuestionCount, xingceAnnotatedCount, shenlunTaskCount, shenlunAnnotatedCount, yearRange: [2008, 2026], honestyNote }`
  - `ranges`：三档统计窗口 `5y`（近5年 `2022–2026`）、`3y`（近3年 `2024–2026`）、`all`（全部 `2008–2026`），每项含 `{ label, minYear, maxYear }`
  - `modules`：固定按 `sec1`..`sec6`、`shenlun` 顺序排列，每项含 `{ id, name, subject ("xingce"|"shenlun"), byRange }`
- **`byRange["5y" | "3y" | "all"]` 结构**：
  - `totalQuestions`、`annotatedQuestions`、`years`（该模块在此窗口内实际存在的升序年份数组）、`yearCount`（`= years.length`）、`summary`（≤ 55 字客观中文摘要，禁用“预测必考”）、`subTypes`（按 `count` 降序）、`knowledgePoints`（按 `count` 降序；`shenlun` 恒为 `[]`）。
  - 单条统计项字段：`{ name, count, pct, yearHits, totalYears, byYear: [{ year, count }], filterType ("subType"|"knowledgePoint"), filterValue, parentSubType? }`（`knowledgePoint` 项附加出现频次最高的所属 `parentSubType`）。
- **多标签拆分与去噪口径**：
  - 行测题 `knowledgePoint` 按顿号 `、` 拆分并 `trim()`、同题内去重后分别计次；占比分母为当前窗口已标注题量 `annotatedQuestions`（`subTypes` 以有 `subType` 标注题量为分母）。
  - **`sec6`（资料分析）**：剥离材料形态标签 `{"综合资料", "文字资料", "统计表", "统计图", "图表资料", "表格资料"}`；剥离后非空则仅统计剩余实质考点。
  - **`sec3`（言语理解）**：同一题拆分后标签数 `> 1` 时，剥离外壳题型标签 `{"实词填空", "混搭填空", "成语填空"}`，保留真正解题考点；若仅含外壳标签则保留以防丢题。
- **诚实分母与申论口径**：
  - **`sec1`（政治理论）** 2025 年起独立成模块，因此在 `5y` / `3y` / `all` 三个窗口下 `years` 均诚实记录为 `[2025, 2026]`、`totalYears === 2`（前端展示 `x/2年`，不虚构为 `x/5年`）。
  - **`shenlun`（申论）** 仅统计大题 `subType`（过滤空串，`annotatedQuestions` 如实记录有效标注数），`knowledgePoints` 恒为 `[]`。
- **与专项训练引擎（`training.js`）闭环契约**：
  - 前端点击「刷专项」时，按条目 `filterType` 传入 `subType` 或 `knowledgePoint` 及当前 `yearRange`。
  - `training.js` 的 `matchesKnowledgePoint(q, knowledgePoint)` 将 `q.knowledgePoint` 按 `'、'` 拆分为原子标签集合并执行**精确成员匹配**（禁止子串误匹配，如 `几何公式类-平面图形` 不会误中 `几何公式类-立体图形`）；支持单字符串与数组（OR）形态，空值或 `'all'` 保持 100% 向后兼容；`buildTopicPracticePaper` 透传 `topicConfig.knowledgePoint` 并在标题中优先展示该考点名。

---

## 6. 解析器校验规则与容错契约（`schema.js` & `parser.js`）

### 6.1 `validatePaper(paper)` 校验分级

返回格式固定：`{ valid: boolean, errors: ValidationIssue[], warnings: ValidationIssue[], stats: object }`（其中 `valid === (errors.length === 0)`）。

| 级别 | 触发条件（行测 / 申论） | 处理策略 |
| :--- | :--- | :--- |
| **Error（阻断入库）** | 1. 缺失 `title` 或 `subject` 非 `"xingce"\|"shenlun"`；<br>2. 行测 `questions` 为空数组，或申论 `tasks` 为空数组；<br>3. 存在重复 `question.id`；<br>4. 某题完全缺失题干 `stem`；<br>5. 申论大题 `score <= 0` 或非有限数。 | 禁止直接入库，在可视化校对面板顶部红标阻断，引导用户定位异常题修补 |
| **Warning（允许入库但高亮提示）** | 1. 行测某题缺少 1–4 个选项（如缺 `D`）；<br>2. 行测某题 `answer` 为空（尚未粘贴答案块）；<br>3. 行测 `answer` 不在 `A/B/C/D` 范围内；<br>4. 行测总题号不连续（如漏掉第 42 题）；<br>5. 申论某题缺少 `rubric` 采分点，或 `sum(rubric.score) !== task.score`；<br>6. 配图 `img` 非合法 `data:image/` 前缀或空串。 | 允许用户查看后一键修补，也允许带提醒先入库做练习 |

### 6.2 `parseRawPaper(rawText, options)` 多格式兼容规则

| 输入格式 | 核心识别与剥离规则 |
| :--- | :--- |
| **A. 标准 JSON** | 自动识别 `{...}` 尝试 `JSON.parse`，走 `validatePaper()` 校验 |
| **B. 行测 TXT / MD / 网页复制文本** | 1. **题号兼容**：`1.` `1、` `1．` `(1)` `（1）` `【1】` `第1题`；<br>2. **选项兼容**：同行（`A. xx  B. xx  C. xx  D. xx`）与分行（`A.` `A、` `A．` `A `）；<br>3. **组合题保护**：题干内的 `①②③④` 不被误切为新题号；<br>4. **材料绑定**：识别「根据以下资料，回答 X～Y 题」自动抽离为 `materials[]`；<br>5. **模块识别**：自动匹配政治理论/常识判断/言语理解/数量关系/判断推理/资料分析标题，未匹配则按题量归类 |
| **C. 答案块提取 (`extractAnswerKey`)** | 兼容三种主流格式：① 分段紧凑式 `1-5 ABCDA 6-10 BCDAA`；② 编号对式 `1.A 2.B 3、C`；③ 纯字母连续串（如 120 位 `[A-D]` 字符串） |
| **D. 申论 TXT / MD** | 识别 `给定材料` / `给定资料` / `材料1` / `资料一` 切分 `materials[]`；识别 `作答要求` / `一、` / `第一题` 切分 `tasks[]`，正则提取 `（15分）` 与 `不超过250字` / `1000-1200字` 填充 `score`、`minChars`、`maxChars` |
| **E. PDF 提取文本** | 接受纯文本或按页数组，自动剥离页眉页脚噪音（如 `第 3 页 / 共 24 页`、`— 5 —`、重复机构水印行）后再交由行测/申论流水线 |

**解析返回契约**：
```ts
{
  paper: XingcePaper | ShenlunPaper,
  subject: 'xingce' | 'shenlun',
  confidence: number, // 0 ~ 1，按完整题干+4选项+答案覆盖率综合计算
  issues: Array<{ severity: 'error' | 'warn', qid: number | string | null, message: string }>,
  stats: { total: number, complete: number, missingOptions: number, hasAnswersCount: number }
}
```
并配套提供 `patchQuestion(paper, qid, patch)` 纯函数，供可视化校对面板现场修补任意题目的题干、选项、答案或解析并实时重算 `issues` 与 `confidence`。

### 6.3 构建期全库质量校验红线（`validate_data.py` & `schema.js`）

除上述入库前实时校验外，内置题库构建流水线（`python scripts/build_all.py` / `scripts/validate_data.py`）与前端 Schema 测试执行以下永久性防回归断言：

1. **全库 25 套行测（3,024 题）「答案 vs 解析结论一致性校验」**：通过 `ANALYSIS_CONCLUSION_RE` 提取每题 `analysis` 末尾结论答案并与 `q["answer"]` 严格比对；**2026 年严禁入白名单、必须 120/120 严格一致**；全库仅允许 4 道人工核实的历史原题瑕疵/双解析特例显式登记于 `ANSWER_ANALYSIS_WHITELIST`：
   - `("fj-2025-xingce", 76)`（含解析一 `D` 与解析二 `A` 双解析）
   - `("fj-2012-xingce-lk915", 120)`（原题选项不严谨，粉笔结论 `C`、`D` 均无法推出）
   - `("fj-2018-xingce-xuandiaosheng", 100)`（原题四项均错，粉笔备注无正确答案）
   - `("fj-2023-xingce", 115)`（原题争议，粉笔结论 `AD`）
2. **Markdown 原始转义符归零校验**：构建阶段通过 `unescape_md_chars()`（避开 HTML 标签属性与图片 URL）还原残留的 `\~`、`\*`、`\_`、`\-`（覆盖 `clean_plain_text`、`format_option_value`、`inline_md_to_html` 含 `<u>`/`<strong>` 内文本，累计清洗 670 处至 0 处）；`validate_data.py` 强制断言全部 25 套行测的 `stem` / `options` / `analysis` 不含 `\\[~*_\-]`。
3. **`fj-2026-xingce` `mat2` 材料去重校验**：构建阶段仅针对 `fj-2026-xingce` 的 `mat2` 在同时存在 `<figure class="material-figure">` 与 `<table class="material-table">` 时剥离冗余 HTML 表格（保留原高清表格图及全库其余 26 张独立材料表格）；`validate_data.py` 断言 `mat2` 含 `<figure class="material-figure">` 且不含 `<table`。
4. **选项内配图统计契约（`schema.js`）**：`validateXingcePaper` 除检测 `q.img` / `q.imgs` 外，同步扫描 `q.options` 各值是否含 `/<img\b/i`，确保仅选项含图的题目（如 `fj-2026-xingce` Q109 的 4 张饼图）准确计入 `stats.withImageCount`（验证 `fj-2026-xingce` 的 `withImageCount === 9`）。

---

## 7. 本地持久化核心对象参考（`IndexedDB`）

为确保 `storage.js`、`analytics.js` 与前端页面字段完全对齐，约定四张核心存储表：

1. **`customPapers`**：主键 `id`，存放与内置真题完全一致 Schema 的自定义试卷对象。
2. **`attempts`**：主键 `id`，核心字段：
   - `paperId`, `paperTitle`, `subject`, `status` (`"in_progress" | "submitted"`), `startedAt`, `submittedAt`, `elapsedSeconds`
   - 行测专用：`answers: Record<qid, "A"|"B"|"C"|"D">`, `flagged: number[]`（存疑题号）, **`questionTimes: Record<qid, number>`**（后台静默累计的每题停留秒数）, `report`（交卷后快照得分）
   - 申论专用：`taskAnswers: Record<taskId, string>`, `highlights: Record<materialId, string[]>`, `checkedRubrics: Record<taskId, string[]>`, `aiGrades: Record<taskId, AiGradeResult>`
3. **`wrongBook`**：主键 `${paperId}:${qid}`，记录 `paperId`, `paperTitle`, `subject`, `sectionId`, `sectionName`, `qid`, `wrongCount`, `lastWrongAnswer`, `correctAnswer`, `flaggedOnly`, `mastered: boolean`, `updatedAt`。
4. **`settings`**：单例键 `"app_settings"`，包含 `byok`（`providerId`, `protocol`, `apiKey`, `baseUrl`, `model`）与 `ui`（`fontSize: "sm"|"md"|"lg"`, `showTimer: boolean`, `targetCity: string`, `targetScore200: number`）。
