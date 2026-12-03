# BYOK 模式深度调研与申论 AI 批改实现方案

> 文档定位：面向核心引擎（`core-dev`）与前端交互（`ui-dev`）的 **BYOK（Bring Your Own Key，自带密钥）** 架构调研报告与工程落地指南。  
> 核心目标：在**零后端运维成本、隐私不出本机**的前提下，为申论主观题提供稳定、低成本、可容错、跨多模型服务商的 AI 批改能力。

---

## 1. 业内成熟 BYOK 产品深度横评

通过调研当前主流开源与商业 BYOK 客户端，行业已经形成三条清晰的技术路线：**纯浏览器客户端（Web/PWA）**、**本地原生壳（Desktop/Mobile Wrapper）**、**自托管前后端分离（Self-Hosted Proxy）**。

### 1.1 五款代表产品架构对比矩阵

| 维度 | **LobeChat** | **ChatBox** | **TypingMind** | **Cherry Studio** | **LibreChat** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **主要形态** | Web / PWA / Docker / Vercel 混合 | 桌面客户端（Electron）+ 移动端 + Web | Web-First / PWA（个人版纯前端；Teams 含服务端） | 桌面全能工作台（Electron + React） | 全栈自托管 Web 服务（Node.js + MongoDB/Docker） |
| **密钥存储位置** | 纯前端存浏览器 LocalStorage；自托管可配服务端 `.env` / 数据库 | 本地磁盘配置文件 / 系统安全存储 | 浏览器 `localStorage`（个人版绝不上传至官方服务器） | 本地磁盘加密配置 / 客户端数据库 | 服务端 `.env` 全局注入，或 `user_provided` 用户自带密钥加密入库 |
| **网络请求路径** | 支持“客户端直连”与“Next.js 服务端代理转发”双模式切换 | 桌面端走原生网络层直连各厂商 API，无浏览器 CORS 限制 | 个人版默认浏览器 `fetch` 直连；遇跨域/插件场景可配自定义代理 | 桌面端由原生/主进程发起请求，天然绕过浏览器 CORS | 浏览器 → LibreChat Node 后端 → 上游 LLM API（Server-to-Server） |
| **多服务商抽象** | 统一 Provider Runtime（OpenAI 兼容 + Gemini/Claude/Ollama 独立适配器） | 预设主流服务商 + 自定义 OpenAI 兼容端点 | OpenAI 兼容端点 + 原生 Gemini/Claude + 自定义 Base URL | 高度完善的多服务商面板，支持一键增删模型、测速与局部代理 | 通过 `librechat.yaml` 统一编排自定义端点与多租户权限 |
| **核心优势与借鉴点** | **双模式切换**（直连 vs 代理）+ 清晰的服务商连通性检测 UI | **零后端部署** + 跨桌面/移动端的本地优先哲学 | **静态纯前端即可交付完整 BYOK 体验**，极低托管成本 | **国内模型友好度极高**（DeepSeek/硅基流动/通义/Kimi/Ollama 开箱即用） | 适合团队多账号集中管理，但运维重，不适合轻量个人工具 |

### 1.2 本项目的架构选型结论

本平台定位为「个人长期自用 + 可静态部署公开 + 平滑打包 EXE/APK」，因此采用 **「TypingMind 轻量静态前端 + ChatBox/Cherry Studio 原生无 CORS 升级」的混合演进架构**：

1. **Web / PWA 形态**：零服务端，纯前端静态托管，API Key 仅存于本地 `IndexedDB`；优先支持允许浏览器直连的服务商，同时允许用户填写自定义 Base URL / Cloudflare Worker 个人中转以解决国内大模型 CORS 限制。
2. **Tauri 2（EXE）与 Capacitor（APK）形态**：将底层 HTTP 请求抽象为可插拔的 `transportFetch`，打包为 EXE/APK 时自动切换至 `@tauri-apps/plugin-http` 或 `CapacitorHttp`，彻底消除 CORS，达到与 Cherry Studio / ChatBox 一致的开箱直连体验。

---

## 2. 多服务商 Adapter 统一抽象设计

为了避免业务代码被某一家厂商接口绑死，`app/src/core/byok.js` 采用**「三协议适配器 + 预设服务商目录」**设计：绝大多数国内与海外模型均复用 `openai-compatible` 适配器，仅对协议差异较大的 Google Gemini 与本地 Ollama 提供原生兼容分支。

### 2.1 统一内部契约

```ts
export interface ByokConfig {
  providerId: 'deepseek' | 'siliconflow' | 'dashscope' | 'moonshot' | 'openrouter' | 'openai' | 'gemini' | 'ollama' | 'custom';
  protocol: 'openai' | 'gemini' | 'ollama';
  apiKey: string;            // Ollama 可留空
  baseUrl: string;           // 支持用户覆盖为自定义代理或自建 Worker URL
  model: string;
  timeoutMs?: number;        // 默认连通测试 12000ms，申论批改 90000ms
  extraHeaders?: Record<string, string>;
}

export interface ChatRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;      // 申论批改推荐 0.2，保证打分稳定性
  maxTokens?: number;        // 申论批改推荐 2048
  jsonMode?: boolean;        // 请求模型尽量返回 JSON
  stream?: boolean;
  onChunk?: (deltaText: string, fullText: string) => void;
  signal?: AbortSignal;
}
```

### 2.2 预设服务商目录与推荐申论批改模型

| `providerId` | 名称 | 协议类型 | 默认 `baseUrl` | 推荐中文申论模型 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `deepseek` | DeepSeek 官方 | `openai` | `https://api.deepseek.com/v1` | `deepseek-chat`（V3） / `deepseek-reasoner` | 中文公文理解强、性价比极高 |
| `siliconflow` | 硅基流动 SiliconFlow | `openai` | `https://api.siliconflow.cn/v1` | `deepseek-ai/DeepSeek-V3`、`Qwen/Qwen2.5-72B-Instruct` | 国内高速聚合，新用户常有免费额度 |
| `dashscope` | 通义千问 DashScope | `openai` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus`、`qwen-max` | 阿里云 OpenAI 兼容端，中文语感稳健 |
| `moonshot` | Moonshot (Kimi) | `openai` | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` / `kimi-k2` | 长材料理解优秀 |
| `openrouter` | OpenRouter 聚合 | `openai` | `https://openrouter.ai/api/v1` | `deepseek/deepseek-chat`、`google/gemini-2.5-flash` | **浏览器 CORS 友好**，纯 Web 零配置直连首选 |
| `openai` | OpenAI 官方 | `openai` | `https://api.openai.com/v1` | `gpt-4o-mini`、`gpt-4.1-mini` | 遵循标准 JSON Mode 最好 |
| `gemini` | Google Gemini 原生 | `gemini` | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash`、`gemini-2.5-pro` | **浏览器可直连**，提供免费层额度 |
| `ollama` | 本地 Ollama | `openai` / `ollama` | `http://localhost:11434/v1` | `qwen2.5:14b`、`deepseek-r1:14b` | 完全离线免费，需配置 `OLLAMA_ORIGINS` |
| `custom` | 自定义兼容 / Worker 代理 | `openai` | 用户自定义 | 用户自定义 | 接自建 Cloudflare Worker、One-API、New-API 等 |

### 2.3 三类协议适配要点

1. **OpenAI Compatible Adapter（`protocol: 'openai'`）**：
   - 端点：`POST ${baseUrl.replace(/\/+$/, '')}/chat/completions`
   - 鉴权：`Authorization: Bearer ${apiKey}`（当 `providerId === 'ollama'` 且 `apiKey` 为空时可省略或填 `ollama`）。
   - 请求体：`{ model, messages: [{ role: 'system', content }, { role: 'user', content }], temperature, max_tokens, stream }`；仅在确定支持的厂商开启 `response_format: { type: 'json_object' }`，否则靠 Prompt 约束 + 容错提取器兜底，防止部分兼容端报 `400 unsupported parameter`。
   - 流式解析：读取 `ReadableStream`，按 `\n` 拆行，解析 `data: {...}` 中的 `choices[0].delta.content`（同时兼容部分推理模型返回的 `reasoning_content`，但不拼入最终 JSON 解析串），遇 `data: [DONE]` 结束。
2. **Google Gemini Native Adapter（`protocol: 'gemini'`）**：
   - 端点：
     - 非流式：`POST ${baseUrl}/models/${model}:generateContent`
     - 流式：`POST ${baseUrl}/models/${model}:streamGenerateContent?alt=sse`
   - 鉴权：**强烈推荐使用请求头 `x-goog-api-key: ${apiKey}`** 而非拼接 `?key=...` 到 URL，避免 Key 留在浏览器历史或代理访问日志中。
   - 请求体：`{ systemInstruction: { parts: [{ text: systemPrompt }] }, contents: [{ role: 'user', parts: [{ text: userPrompt }] }], generationConfig: { temperature, maxOutputTokens, responseMimeType: jsonMode ? 'application/json' : undefined } }`。
   - 响应提取：`candidates[0].content.parts.map(p => p.text).join('')`。
3. **Local Ollama Adapter（`protocol: 'ollama'` 或走其 `/v1` 兼容层）**：
   - Ollama 新版本原生提供 OpenAI 兼容路径 `http://localhost:11434/v1/chat/completions`，可直接复用 `openai` 适配器；若使用原生 `/api/chat`，则以 NDJSON 逐行解析 `message.content` 直至 `done: true`。

---

## 3. 浏览器纯前端直连的 CORS 实测陷阱与解法

### 3.1 为什么会出现 CORS 报错？

纯静态 Web 页面调用外部 LLM API 时，由于请求携带 `Authorization: Bearer ...` 与 `Content-Type: application/json`，浏览器必然先发送 `OPTIONS` 预检请求。只要上游 API 服务器未返回匹配的 `Access-Control-Allow-Origin` 和 `Access-Control-Allow-Headers`，浏览器就会在收到响应前直接拦截，并在控制台抛出：

> `TypeError: Failed to fetch`（JS 代码只能捕获到泛化的 `TypeError`，无法直接读到 HTTP 状态码！）

**工程识别技巧**：在 `testConnection()` 与 `gradeShenlunWithAI()` 中，当捕获到 `TypeError` 且 `navigator.onLine === true` 且不是 `AbortError`（超时）时，应高度怀疑为 **CORS 跨域拦截或代理地址不可达**，并向用户给出明确分层排查指引，绝不能只抛一句“网络错误”。

### 3.2 各主流服务商浏览器 CORS 真实支持现状

| 服务商 / 端点 | 纯浏览器直连（Web/PWA） | 桌面 EXE (Tauri) / 安卓 APK (Capacitor) | 实操建议 |
| :--- | :---: | :---: | :--- |
| **OpenRouter (`openrouter.ai`)** | ✅ 支持 | ✅ 支持 | 纯 Web 无代理直连最省心的聚合入口 |
| **Google Gemini (`generativelanguage.googleapis.com`)** | ✅ 支持（需网络可达） | ✅ 支持 | 支持浏览器直连，建议在 Google Cloud 控制台限制 Referrer |
| **Anthropic (`api.anthropic.com`)** | ⚠️ 条件支持 | ✅ 支持 | 必须附加头 `anthropic-dangerous-direct-browser-access: true` |
| **本地 Ollama (`localhost:11434`)** | ⚠️ 需配置环境变量 | ✅ 支持 | 必须配置 `OLLAMA_ORIGINS="*"`（或具体域名）后重启 Ollama |
| **DeepSeek (`api.deepseek.com`)** | ❌ 普遍触发 CORS 拦截 | ✅ 原生层直连无拦截 | Web 端需走自定义代理（如自建 CF Worker）或 Vite 本地开发代理 |
| **硅基流动 (`api.siliconflow.cn`)** | ❌ 普遍触发 CORS 拦截 | ✅ 原生层直连无拦截 | Web 端需走自定义代理或打包为 EXE/APK |
| **通义千问 (`dashscope.aliyuncs.com`)** | ❌ 普遍触发 CORS 拦截 | ✅ 原生层直连无拦截 | Web 端需走阿里云函数计算/自定义代理或打包为 EXE/APK |
| **Moonshot (`api.moonshot.cn`)** | ❌ 普遍触发 CORS 拦截 | ✅ 原生层直连无拦截 | Web 端需走自定义代理或打包为 EXE/APK |
| **OpenAI (`api.openai.com`)** | ❌ 官方默认不建议且常受限 | ✅ 原生层直连无拦截 | Web 端需走自定义代理 |

> 重要提醒：即使某家服务商阶段性放开了某个节点的 CORS 头，也不能当作长期契约依赖。因此前端「设置页」必须**始终保留可编辑的「自定义接口/代理地址（Base URL）」字段**。

### 3.3 四层工程解法

1. **解法一（终极体验）：EXE / APK 原生 HTTP 层绕过 CORS**  
   在 `app/src/core/byok.js` 中将 `fetch` 参数化（允许注入 `customFetch`）。Web 端默认使用 `window.fetch`；Tauri 2 打包后无缝切到 `@tauri-apps/plugin-http`（底层 Rust `reqwest`）；Capacitor 打包后启用 `CapacitorHttp`（底层 Android 原生网络栈）。原生层完全不受浏览器 CORS 策略约束。
2. **解法二（本地自用开发）：Vite Dev Proxy**  
   在 `app/vite.config.js` 按需添加 `/proxy/deepseek` 等转发规则，适合本地 `npm run dev` 自用调试。
3. **解法三（本地免费离线）：配置 Ollama 跨域白名单**  
   Windows 环境变量新增 `OLLAMA_ORIGINS=*`（或 `http://127.0.0.1:4173`）后彻底退出并重启 Ollama。
4. **解法四（Web 公开版零成本方案）：用户自建 30 行 Cloudflare Worker 中转**  
   免费额度每天 10 万次请求，全球边缘节点，用户 2 分钟即可部署专属代理并在本平台设置页填入该 Worker 地址。

### 3.4 可直接部署的 30 行 Cloudflare Worker 中转模板

> 安全设计：内置**目标域名白名单**（防止被第三方当作开放代理滥用）、完整透传流式 SSE、**绝不打印或存储用户 API Key**。  
> 使用方式：在 Cloudflare Dashboard → Workers → Create Worker 粘贴部署后，在本平台设置页将 Base URL 改为 `https://<你的worker域名>/proxy/https://api.deepseek.com/v1`。

```javascript
const ALLOW_HOSTS = new Set([
  'api.deepseek.com', 'api.siliconflow.cn', 'dashscope.aliyuncs.com',
  'api.moonshot.cn', 'api.openai.com', 'openrouter.ai', 'generativelanguage.googleapis.com'
]);
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-goog-api-key',
};
export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const targetRaw = url.pathname.replace(/^\/proxy\//, '') + url.search;
    let target;
    try { target = new URL(targetRaw); } catch { return new Response('Bad target URL', { status: 400, headers: CORS }); }
    if (!ALLOW_HOSTS.has(target.hostname)) return new Response('Host not allowed', { status: 403, headers: CORS });
    const fwdHeaders = new Headers();
    for (const k of ['content-type', 'authorization', 'x-goog-api-key', 'accept']) {
      if (request.headers.has(k)) fwdHeaders.set(k, request.headers.get(k));
    }
    const upstream = await fetch(target.toString(), {
      method: request.method,
      headers: fwdHeaders,
      body: request.method === 'GET' ? undefined : request.body,
    });
    const resHeaders = new Headers(upstream.headers);
    Object.entries(CORS).forEach(([k, v]) => resHeaders.set(k, v));
    return new Response(upstream.body, { status: upstream.status, headers: resHeaders });
  },
};
```

---

## 4. 密钥本地安全存储策略

纯前端 BYOK 必须对用户**诚实透明**，遵循「最小暴露、默认不导出、一键销毁」原则：

1. **明确风险告知（设置页常驻小字提醒）**：
   - 如实说明：API Key 仅保存在本设备浏览器的本地数据库（`IndexedDB`）中，**绝不上传至本平台任何服务器**；
   - 同时提醒风险：浏览器本地存储并非硬件保险箱，请勿在公共/网吧电脑保存密钥，并强烈建议在模型服务商后台创建**带消费限额的专用子密钥**。
2. **默认不落盘明文导出**：
   - `storage.exportAllBackup()` 默认执行**脱敏清洗**：自动剔除 `settings.byok.apiKey`（替换为 `""` 并标记 `keyRedacted: true`），保留服务商、模型名和作答历史。
   - 仅当用户在导出界面显式勾选「同时导出明文 API Key（高风险，仅限本人私密备份）」并确认后，才允许包含密钥。
3. **界面与日志防护**：
   - 密钥输入框默认 `type="password"` + `autocomplete="off"` + `spellcheck="false"`，提供眼睛图标显隐切换；
   - 严禁在 `console.log`、错误弹窗、Markdown 答题卡导出或 URL Query 中输出完整 API Key（日志如需调试仅显示前 4 位与后 4 位，如 `sk-a1...9f2c`）。
4. **一键清除**：
   - 设置页提供显眼的「清除本地密钥」操作，点击立即清空 `IndexedDB` 中的密钥字段与内存状态，并给出内态确认提示。
5. **跨端演进**：打包为 Tauri 2 EXE 时可进一步接入 `tauri-plugin-stronghold` 或系统凭证管理器（Windows Credential Manager）实现系统级加密存储。

---

## 5. 申论 BYOK 结构化评分设计

### 5.1 System Prompt 模板（贴合福建省考申论阅卷规则）

```text
你是一位经验丰富的福建省公务员考试《申论》阅卷组专家。你的任务是根据给定的【题干与作答要求】、【给定材料摘要】、【官方/参考采分点清单】以及【考生作答】，给出严谨、客观、可落地的结构化批改结果。

评分铁律：
1. 严格紧扣给定的采分点清单逐条核对：
   - 准确命中核心意思与材料规范表达 → status="hit"，给足该点分值；
   - 仅提到部分关键词或表述模糊笼统 → status="partial"，酌情给该点 40%-60% 分值；
   - 完全未涉及或理解偏差 → status="miss"，给 0 分。
2. 严禁虚高打分或泛泛夸奖，也不要脱离给定材料自行臆造采分点。
3. 若题干有字数硬性限制，超出明显或不足 70% 需在 improvements 中扣分说明并体现在 totalScore 中。
4. 若为大作文（议论文，通常 40 分），重点从立意切题、分论点结构、材料与事例结合、语言规范四个维度严格对照采分点定档（一类/二类/三类/四类）。
5. 你必须且只能输出一个合法的 JSON 对象，不要包含任何 Markdown 代码块以外的寒暄、前言或后记。
```

### 5.2 输出 JSON Schema 约束（与 `core-dev/byok.js` 严格对齐）

模型最终输出必须满足以下结构（前端与引擎均以此做类型校验与展示）：

```json
{
  "totalScore": 14.5,
  "maxScore": 20,
  "level": "二类上（结构清晰，细节待补）",
  "rubricMatches": [
    {
      "point": "采分点原文或标题",
      "status": "hit",
      "score": 4.0,
      "comment": "命中「统筹规划」「多元共治」核心词，表述凝练。"
    },
    {
      "point": "第二条采分点",
      "status": "partial",
      "score": 2.0,
      "comment": "提到了资金投入，但漏写了材料中的「长效运维机制」。"
    }
  ],
  "strengths": [
    "分条作答层次清楚，先总后分符合申论阅卷习惯。"
  ],
  "improvements": [
    "第2条口语化偏重，建议改用材料高频规范词「数字赋能」「协同治理」。",
    "当前字数超出上限 35 字，需压缩过渡句。"
  ],
  "rewrittenSample": "一段可直接对照学习的精炼高分改写示范（控制在该题字数要求内）。"
}
```

**字段约束规则**：
- `totalScore`：数值型，强制钳位到 `[0, maxScore]`，保留至多 1 位小数；若模型未给或明显失真，可由引擎按 `sum(rubricMatches[].score)` 复核校正。
- `rubricMatches[].status`：严格限定枚举 `"hit" | "partial" | "miss"`。
- `strengths` / `improvements`：字符串数组，各 1–4 条，拒绝空洞套话。
- `rewrittenSample`：字符串，展示高分示范或核心段落润色。

### 5.3 流式 / 非流式解析容错管道

真实调用各厂商模型时，常见三类脏输出：① DeepSeek-R1 等推理模型输出 `<think>...</think>`；② 模型在 JSON 外包裹 ```` ```json ... ``` ```` 及前后解释文字；③ 流式输出因 `max_tokens` 截断导致尾部缺括号。

`core-dev/byok.js` 必须实现四级清洗容错管道：

1. **流式阶段**：实时通过 `onChunk(delta, fullText)` 将原始生成进度反馈给 UI（可展示“正在逐条核对采分点… 已接收 N 字”或淡显思考流），降低 10–30 秒等待焦虑。
2. **一级清洗**：剥离 `<think>[\s\S]*?</think>` 推理标签，再剥离首尾 Markdown 围栏 ```` ```(?:json)? ````。
3. **二级提取**：若直接 `JSON.parse()` 失败，扫描首个 `{` 到最后一个 `}` 之间的子串重新解析；同时容错处理中文引号错位、尾逗号（`,\s*([}\]])`）。
4. **三级字段归一化与安全兜底**：
   - 将缺失数组字段补默认 `[]`，`status` 非法值归为 `'partial'`，`totalScore` 缺失时用 `rubricMatches` 求和回填；
   - 若彻底无法解析为 JSON（例如用户配了极小本地模型只吐出纯文本评语），**绝不崩溃白屏**，返回 `{ parseFallback: true, totalScore: null, maxScore, level: '原始文本评语', rubricMatches: [], strengths: [], improvements: [], rewrittenSample: '', rawText }`，让前端直接优雅渲染原始文本并提示可切回「离线采分点勾选核分」。

### 5.4 超时控制与精准错误码映射表

所有请求必须绑定 `AbortController`：
- **连通性测试 `testConnection`**：超时 `12,000 ms`（发送极短 `max_tokens: 8` 测试请求，几乎零费用）。
- **申论批改 `gradeShenlunWithAI`**：总超时 `90,000 ms`（支持用户手动点击「取消批改」立即中断）。

| `errorType` | 触发判定条件 | 展示给用户的中文友好提示与排查建议 |
| :--- | :--- | :--- |
| `CORS_BLOCKED` | `TypeError`（Failed to fetch）且浏览器在线、非超时 | **浏览器跨域拦截（CORS）**：当前服务商不支持网页端直连。请改用 OpenRouter / Gemini、在「自定义代理地址」填入您的 Cloudflare Worker 中转，或使用桌面 EXE / 安卓 APK 版。 |
| `AUTH_401` | HTTP `401` / `403` | **API Key 无效或无权限（401）**：请核对密钥是否完整粘贴、未混入前后空格，并确认该密钥拥有所选模型的调用权限。 |
| `QUOTA_402` | HTTP `402` 或返回体含 `insufficient_quota` / `balance` | **账户余额或额度不足（402）**：请前往对应服务商控制台检查剩余额度或消费上限设置。 |
| `RATE_LIMIT_429` | HTTP `429` | **请求过于频繁或触发限流（429）**：请等待 10–30 秒后点击重试，或切换至其他备选模型。 |
| `MODEL_404` | HTTP `404` 或返回 `model_not_found` | **接口路径或模型名不存在（404）**：请检查 Base URL 是否漏掉 `/v1`，以及模型 ID 拼写是否与服务商文档一致。 |
| `TIMEOUT` | `AbortError`（非用户主动取消） | **请求超时**：模型响应过慢或网络波动，请稍后重试；推理模型（如 R1）耗时较长，可换用 `deepseek-chat` / `qwen-plus`。 |
| `NETWORK_OFFLINE` | `!navigator.onLine` | **当前设备处于离线状态**：AI 批改需要联网，您可先使用完全离线的「采分点关键词核分」。 |
| `PARSE_ERROR` | 模型返回内容无法结构化解析 | **返回格式异常，已降级展示原文**：当前模型未严格按 JSON 格式返回，建议切换指令遵循更强的模型。 |
