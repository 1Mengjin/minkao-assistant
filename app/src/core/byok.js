/**
 * 省考刷题平台 - BYOK（自带 API Key）多服务商适配与申论 AI 结构化批改引擎
 * 严格遵循 docs/02_BYOK模式深度调研与实现方案.md：
 * - 三协议适配：OpenAI Compatible / Google Gemini Native / Local Ollama
 * - 支持 injectable fetch（Web fetch / Tauri HTTP / CapacitorHttp / 单元测试 Mock）
 * - 精准区分 CORS 拦截、401/402/429/404、超时、离线并输出中文排查建议
 * - 申论 AI 批改支持流式回调与四级 JSON 解析容错（含 <think> 与 Markdown 围栏剥离及降级兜底）
 */

export const PROVIDERS = Object.freeze([
  {
    id: 'deepseek',
    name: 'DeepSeek 官方',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    apiKeyRequired: true,
    corsBrowserDirect: false,
    corsNote: 'Web 端直连常触发 CORS 拦截，建议填写 Cloudflare Worker 中转地址或使用 EXE/APK 版',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct', 'deepseek-ai/DeepSeek-R1'],
    apiKeyRequired: true,
    corsBrowserDirect: false,
    corsNote: '国内高速聚合，Web 端若遇跨域请配置自定义代理或使用原生客户端',
  },
  {
    id: 'dashscope',
    name: '通义千问 DashScope',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-turbo'],
    apiKeyRequired: true,
    corsBrowserDirect: false,
    corsNote: '阿里云 OpenAI 兼容端，中文公文语感稳健，Web 端建议配合代理中转',
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'kimi-k2'],
    apiKeyRequired: true,
    corsBrowserDirect: false,
    corsNote: '长材料理解优秀，Web 端建议配合代理中转',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter 聚合',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    models: ['deepseek/deepseek-chat', 'google/gemini-2.5-flash', 'openai/gpt-4o-mini'],
    apiKeyRequired: true,
    corsBrowserDirect: true,
    corsNote: '支持纯浏览器直接跨域调用，Web 端零代理首选',
  },
  {
    id: 'openai',
    name: 'OpenAI 官方',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    apiKeyRequired: true,
    corsBrowserDirect: false,
    corsNote: 'JSON 格式遵循度极佳，国内网络需配合代理地址使用',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    apiKeyRequired: true,
    corsBrowserDirect: true,
    corsNote: '支持浏览器原生直连（通过 x-goog-api-key 请求头鉴权），网络可达即可使用',
  },
  {
    id: 'ollama',
    name: '本地 Ollama',
    protocol: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:14b',
    models: ['qwen2.5:14b', 'qwen2.5:7b', 'deepseek-r1:14b'],
    apiKeyRequired: false,
    corsBrowserDirect: true,
    corsNote: '完全离线免费，需设置环境变量 OLLAMA_ORIGINS="*" 后重启 Ollama',
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容 / Worker 代理',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: '',
    models: [],
    apiKeyRequired: false,
    corsBrowserDirect: true,
    corsNote: '支持 Cloudflare Worker 中转、One-API、New-API 等任意兼容端点',
  },
]);

export const CLOUDFLARE_WORKER_TEMPLATE = `const ALLOW_HOSTS = new Set([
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
    const targetRaw = url.pathname.replace(/^\\/proxy\\//, '') + url.search;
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
};`;

export const SHENLUN_SYSTEM_PROMPT = `你是一位经验丰富的福建省公务员考试《申论》阅卷组专家。你的任务是根据给定的【题干与作答要求】、【给定材料摘要】、【官方/参考采分点清单】以及【考生作答】，给出严谨、客观、可落地的结构化批改结果。

评分铁律：
1. 严格紧扣给定的采分点清单逐条核对：
   - 准确命中核心意思与材料规范表达 → status="hit"，给足该点分值；
   - 仅提到部分关键词或表述模糊笼统 → status="partial"，酌情给该点 40%-60% 分值；
   - 完全未涉及或理解偏差 → status="miss"，给 0 分。
2. 严禁虚高打分或泛泛夸奖，也不要脱离给定材料自行臆造采分点。
3. 若题干有字数硬性限制，超出明显或不足 70% 需在 improvements 中扣分说明并体现在 totalScore 中。
4. 若为大作文（通常 40 分），重点从立意切题、分论点结构、材料与事例结合、语言规范四个维度定档（一类/二类/三类/四类）。
5. 你必须且只能输出一个合法的 JSON 对象，结构如下：
{
  "totalScore": 14.5,
  "maxScore": 20,
  "level": "二类上（要点较全，表述可更精炼）",
  "rubricMatches": [
    { "point": "采分点内容", "status": "hit", "score": 4.0, "comment": "具体点评" }
  ],
  "strengths": ["亮点1"],
  "improvements": ["改进建议1"],
  "rewrittenSample": "精炼的高分改写示范"
}`;

export const DEFAULT_MAX_TOKENS = 16384;
export const MIN_MAX_TOKENS = 512;
export const MAX_MAX_TOKENS = 131072;

export function normalizeMaxTokens(value, fallback = DEFAULT_MAX_TOKENS) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(MIN_MAX_TOKENS, Math.min(MAX_MAX_TOKENS, Math.round(num)));
}

export function getProviderPreset(providerId) {
  return PROVIDERS.find((p) => p.id === providerId) || PROVIDERS[PROVIDERS.length - 1];
}

let cachedTauriFetch = null;

/**
 * 判断当前是否处于原生客户端（Tauri EXE / Capacitor APK）运行时
 */
export function isNativeRuntime() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.__TAURI_INTERNALS__ ||
    window.Capacitor?.isNativePlatform?.() ||
    window.location?.hostname === 'tauri.localhost'
  );
}

/**
 * 解析当前环境最佳网络请求实现：
 * - Tauri 桌面端自动加载 @tauri-apps/plugin-http 绕过 CORS
 * - Capacitor 安卓端由 CapacitorHttp 自动接管全局 fetch
 * - Web 浏览器与 Node 单元测试使用 globalThis.fetch
 */
async function resolveDefaultFetch() {
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
    if (cachedTauriFetch) return cachedTauriFetch;
    try {
      const mod = await import('@tauri-apps/plugin-http');
      if (typeof mod?.fetch === 'function') {
        cachedTauriFetch = mod.fetch;
        return cachedTauriFetch;
      }
    } catch {
      // 回退到全局 fetch
    }
  }
  return globalThis.fetch;
}

/**
 * 脱敏展示密钥（严禁日志打印明文）
 */
export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}...${s.slice(-4)}`;
}

/**
 * 解析最终生效的配置（合并预设与用户自定义覆盖）
 */
export function resolveByokConfig(config = {}) {
  const preset = getProviderPreset(config.providerId || 'deepseek');
  const protocol = config.protocol || preset.protocol || 'openai';
  const rawBase = (config.proxyUrl || config.baseUrl || preset.baseUrl || '').trim();
  const baseUrl = rawBase.replace(/\/+$/, '');
  const model = (config.model || preset.defaultModel || '').trim();
  const apiKey = String(config.apiKey || '').trim();
  const maxTokens = normalizeMaxTokens(config.maxTokens);

  return {
    providerId: preset.id,
    providerName: preset.name,
    protocol,
    baseUrl,
    model,
    apiKey,
    maxTokens,
    apiKeyRequired: preset.apiKeyRequired,
    extraHeaders: config.extraHeaders && typeof config.extraHeaders === 'object' ? config.extraHeaders : {},
  };
}

/**
 * 供设置页实时表单校验使用
 */
export function validateByokConfig(config = {}) {
  const resolved = resolveByokConfig(config);
  const errors = [];
  const warnings = [];

  if (!resolved.baseUrl) {
    errors.push('请填写接口地址（Base URL 或代理地址）');
  } else if (!/^https?:\/\/.+/i.test(resolved.baseUrl)) {
    errors.push('接口地址必须以 http:// 或 https:// 开头');
  }

  if (!resolved.model) {
    errors.push('请填写或选择模型名称（Model）');
  }

  if (resolved.apiKeyRequired && !resolved.apiKey) {
    errors.push(`当前服务商（${resolved.providerName}）需要填写 API Key`);
  }

  if (resolved.apiKey && /\s/.test(resolved.apiKey)) {
    errors.push('API Key 中包含多余空格或换行，请重新粘贴');
  }

  if (config.maxTokens !== undefined && config.maxTokens !== null && config.maxTokens !== '') {
    const rawMax = Number(config.maxTokens);
    if (!Number.isFinite(rawMax) || rawMax < MIN_MAX_TOKENS || rawMax > MAX_MAX_TOKENS) {
      errors.push(`最大输出 Token（maxTokens）需在 ${MIN_MAX_TOKENS}–${MAX_MAX_TOKENS} 之间`);
    }
  }

  const preset = getProviderPreset(resolved.providerId);
  if (!preset.corsBrowserDirect && !config.proxyUrl && resolved.baseUrl === preset.baseUrl) {
    warnings.push(preset.corsNote);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    resolved,
  };
}

function classifyHttpError(status, bodyText = '') {
  const lower = String(bodyText || '').toLowerCase();

  if (status === 401 || status === 403) {
    return {
      errorType: 'AUTH_401',
      hint: 'API Key 无效或无调用权限（401/403）：请核对密钥是否完整粘贴、未混入前后空格，并确认该密钥具备所选模型权限。',
    };
  }
  if (status === 402 || lower.includes('insufficient_quota') || lower.includes('insufficient_balance') || lower.includes('balance')) {
    return {
      errorType: 'QUOTA_402',
      hint: '账户余额或额度不足（402）：请前往对应服务商控制台检查剩余额度或消费上限设置。',
    };
  }
  if (status === 429) {
    return {
      errorType: 'RATE_LIMIT_429',
      hint: '请求过于频繁或触发限流（429）：请等待 10–30 秒后重试，或切换至其他备选模型。',
    };
  }
  if (status === 404 || lower.includes('model_not_found')) {
    return {
      errorType: 'MODEL_404',
      hint: '接口路径或模型名不存在（404）：请检查 Base URL 是否漏掉 /v1，以及模型 ID 拼写是否与服务商文档一致。',
    };
  }
  if (status >= 500) {
    return {
      errorType: 'SERVER_ERROR',
      hint: `服务商接口暂时异常（HTTP ${status}）：建议稍后重试或切换其他服务商。`,
    };
  }
  return {
    errorType: 'HTTP_ERROR',
    hint: `请求被服务商拒绝（HTTP ${status}）：${bodyText ? bodyText.slice(0, 160) : '请检查参数与接口地址'}`,
  };
}

function classifyFetchException(err, timedOut, userAborted) {
  if (userAborted) {
    return {
      errorType: 'ABORTED',
      hint: '已手动取消本次 AI 请求。',
    };
  }
  if (timedOut || err?.name === 'AbortError') {
    return {
      errorType: 'TIMEOUT',
      hint: '请求超时：模型响应过慢或网络波动，请稍后重试；推理模型（如 R1）耗时较长，可换用 deepseek-chat / qwen-plus。',
    };
  }
  if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false) {
    return {
      errorType: 'NETWORK_OFFLINE',
      hint: '当前设备处于离线状态：AI 批改需要联网，您可先使用完全离线的「采分点关键词核分」。',
    };
  }
  // 浏览器端 TypeError: Failed to fetch 在在线状态下高度对应 CORS 拦截或代理不可达
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed|cors/i.test(String(err?.message || ''))) {
    return {
      errorType: 'CORS_BLOCKED',
      hint: '疑似被浏览器跨域拦截（CORS）或代理地址不可达：当前服务商可能不支持网页直连。建议改用 OpenRouter / Gemini、在设置页填入 Cloudflare Worker 代理地址，或使用桌面 EXE / 安卓 APK 版。',
    };
  }
  return {
    errorType: 'NETWORK_ERROR',
    hint: `网络请求失败：${err?.message || '未知错误'}`,
  };
}

function buildRequestSpec(resolved, { systemPrompt, userPrompt, temperature = 0.2, maxTokens = DEFAULT_MAX_TOKENS, stream = false, jsonMode = false }) {
  if (resolved.protocol === 'gemini') {
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const url = `${resolved.baseUrl}/models/${encodeURIComponent(resolved.model)}:${action}`;
    const headers = {
      'Content-Type': 'application/json',
      'x-goog-api-key': resolved.apiKey,
      ...resolved.extraHeaders,
    };
    const body = {
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: maxTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
      ...(systemPrompt ? { systemInstruction: { parts: [{ text: systemPrompt }] } } : {}),
    };
    return { url, headers, body };
  }

  // OpenAI Compatible（涵盖 DeepSeek / SiliconFlow / DashScope / Moonshot / OpenRouter / OpenAI / Ollama / Custom）
  const url = `${resolved.baseUrl}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json',
    ...resolved.extraHeaders,
  };
  if (resolved.apiKey) {
    headers.Authorization = `Bearer ${resolved.apiKey}`;
  } else if (resolved.providerId === 'ollama') {
    headers.Authorization = 'Bearer ollama';
  }

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: userPrompt });

  const body = {
    model: resolved.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: Boolean(stream),
  };

  return { url, headers, body };
}

function parseSseLines(lines, protocol, state, onChunk) {
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) continue;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') continue;

    let parsed;
    try {
      parsed = JSON.parse(dataStr);
    } catch {
      continue;
    }

    state.sawSseData = true;
    let delta = '';
    if (protocol === 'gemini') {
      const candidate = parsed?.candidates?.[0];
      if (candidate?.finishReason) state.finishReason = candidate.finishReason;
      const parts = candidate?.content?.parts;
      if (Array.isArray(parts)) {
        const textParts = [];
        for (const p of parts) {
          if (p?.thought) {
            state.sawReasoning = true;
          } else if (p?.text) {
            textParts.push(p.text);
          }
        }
        delta = textParts.join('');
      }
    } else {
      const choice = parsed?.choices?.[0];
      if (choice?.finish_reason) state.finishReason = choice.finish_reason;
      if (choice?.delta?.reasoning_content) state.sawReasoning = true;
      // OpenAI 兼容格式（忽略 reasoning_content，避免污染最终 JSON 结构）
      delta = choice?.delta?.content || '';
    }

    if (delta) {
      state.fullText += delta;
      if (typeof onChunk === 'function') {
        onChunk(delta, state.fullText);
      }
    }
  }
}

/**
 * 读取 SSE 流并按协议增量提取文本与截断状态
 */
async function readSseStream(response, protocol, onChunk) {
  const state = {
    fullText: '',
    finishReason: '',
    sawReasoning: false,
    sawSseData: false,
  };
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (/^data:/m.test(text)) {
      parseSseLines(text.split(/\r?\n/), protocol, state, onChunk);
      return state;
    }
    try {
      const json = JSON.parse(text);
      const extracted = extractNonStreamMeta(json, protocol);
      if (extracted.text && typeof onChunk === 'function') onChunk(extracted.text, extracted.text);
      return {
        fullText: extracted.text,
        finishReason: extracted.finishReason,
        sawReasoning: extracted.sawReasoning,
        sawSseData: false,
      };
    } catch {
      if (text && typeof onChunk === 'function') onChunk(text, text);
      return { ...state, fullText: text };
    }
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let rawBuffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const decoded = decoder.decode(value, { stream: true });
    buffer += decoded;
    if (!state.sawSseData && rawBuffer.length < 256 * 1024) {
      rawBuffer += decoded;
    }

    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    parseSseLines(lines, protocol, state, onChunk);
  }

  if (buffer.trim()) {
    parseSseLines([buffer], protocol, state, onChunk);
  }

  // 某些代理返回非标准 content-type 且实际为普通 JSON 响应时，平滑兜底解析
  if (!state.sawSseData && !state.fullText && rawBuffer.trim()) {
    try {
      const json = JSON.parse(rawBuffer);
      const extracted = extractNonStreamMeta(json, protocol);
      state.fullText = extracted.text;
      state.finishReason = extracted.finishReason;
      state.sawReasoning = extracted.sawReasoning;
      if (state.fullText && typeof onChunk === 'function') {
        onChunk(state.fullText, state.fullText);
      }
    } catch {
      // 保留空状态交由调用方统一报错
    }
  }

  return state;
}

/**
 * 提取非流式响应正文与状态元信息
 */
function extractNonStreamMeta(json, protocol) {
  if (protocol === 'gemini') {
    const candidate = json?.candidates?.[0];
    const parts = candidate?.content?.parts;
    let sawReasoning = false;
    let text = '';
    if (Array.isArray(parts)) {
      const textParts = [];
      for (const p of parts) {
        if (p?.thought) {
          sawReasoning = true;
        } else if (p?.text) {
          textParts.push(p.text);
        }
      }
      text = textParts.join('');
    }
    return {
      text,
      finishReason: candidate?.finishReason || '',
      sawReasoning,
    };
  }
  const choice = json?.choices?.[0];
  return {
    text: choice?.message?.content || '',
    finishReason: choice?.finish_reason || '',
    sawReasoning: Boolean(choice?.message?.reasoning_content),
  };
}

/**
 * 带超时与外部 AbortSignal 联动的 fetch 封装
 */
async function executeWithTimeout(fetchImpl, url, init, timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let userAborted = false;

  const onExternalAbort = () => {
    userAborted = true;
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      userAborted = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    return { response, timedOut, userAborted };
  } catch (err) {
    throw Object.assign(err || new Error('Fetch failed'), { _timedOut: timedOut, _userAborted: userAborted });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * 轻量连通性测试
 * @param {object} config
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: boolean, latencyMs: number, model: string, providerId: string, errorType: string|null, hint: string }>}
 */
export async function testConnection(config, options = {}) {
  const validation = validateByokConfig(config);
  const { resolved } = validation;

  if (!validation.valid) {
    return {
      ok: false,
      latencyMs: 0,
      model: resolved.model,
      providerId: resolved.providerId,
      errorType: 'INVALID_CONFIG',
      hint: validation.errors[0],
    };
  }

  const fetchImpl = options.customFetch || options.fetchImpl || (await resolveDefaultFetch());
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      latencyMs: 0,
      model: resolved.model,
      providerId: resolved.providerId,
      errorType: 'NETWORK_ERROR',
      hint: '当前运行环境不支持 fetch 网络请求',
    };
  }

  const timeoutMs = options.timeoutMs || config?.timeoutMs || 12000;
  const spec = buildRequestSpec(resolved, {
    systemPrompt: '',
    userPrompt: '请仅回复OK',
    temperature: 0,
    maxTokens: 8,
    stream: false,
    jsonMode: false,
  });

  const startTime = Date.now();
  try {
    const { response } = await executeWithTimeout(
      fetchImpl,
      spec.url,
      {
        method: 'POST',
        headers: spec.headers,
        body: JSON.stringify(spec.body),
      },
      timeoutMs,
      options.signal
    );

    const latencyMs = Date.now() - startTime;

    if (!response.ok) {
      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch {
        // ignore
      }
      const classified = classifyHttpError(response.status, bodyText);
      return {
        ok: false,
        latencyMs,
        model: resolved.model,
        providerId: resolved.providerId,
        errorType: classified.errorType,
        hint: classified.hint,
      };
    }

    // 校验返回为合法 JSON
    try {
      await response.json();
    } catch {
      return {
        ok: false,
        latencyMs,
        model: resolved.model,
        providerId: resolved.providerId,
        errorType: 'PARSE_ERROR',
        hint: '接口返回了非 JSON 内容，请确认 Base URL 指向的是 API 端点而非网页地址。',
      };
    }

    return {
      ok: true,
      latencyMs,
      model: resolved.model,
      providerId: resolved.providerId,
      errorType: null,
      hint: `连接成功（${latencyMs}ms）`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startTime;
    const classified = classifyFetchException(err, Boolean(err?._timedOut), Boolean(err?._userAborted));
    return {
      ok: false,
      latencyMs,
      model: resolved.model,
      providerId: resolved.providerId,
      errorType: classified.errorType,
      hint: classified.hint,
    };
  }
}

/**
 * 四级 JSON 容错提取器（剥离 <think>、Markdown 代码块、前后寒暄、尾逗号）
 */
export function extractJsonFromLLMText(rawText) {
  let text = String(rawText || '').trim();
  if (!text) return null;

  // 1) 剥离推理模型 <think>...</think>
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // 2) 优先提取 ```json ... ``` 或 ``` ... ``` 围栏内容
  const fenceMatches = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  const candidates = [];
  for (const m of fenceMatches) {
    if (m[1] && m[1].trim()) candidates.push(m[1].trim());
  }
  candidates.push(text);

  // 3) 尝试直接解析及首尾大括号切片解析
  for (const cand of candidates) {
    const attempts = [cand];
    const firstBrace = cand.indexOf('{');
    const lastBrace = cand.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      attempts.push(cand.slice(firstBrace, lastBrace + 1));
    }

    for (const str of attempts) {
      try {
        const obj = JSON.parse(str);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          return obj;
        }
      } catch {
        // 清理尾逗号后重试
        try {
          const cleaned = str.replace(/,\s*([}\]])/g, '$1');
          const obj = JSON.parse(cleaned);
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
            return obj;
          }
        } catch {
          // continue
        }
      }
    }
  }

  return null;
}

function normalizeGradeResult(parsedObj, maxScore, rawText) {
  const safeMax = typeof maxScore === 'number' && maxScore > 0 ? maxScore : Number(parsedObj?.maxScore) || 100;

  if (!parsedObj) {
    return {
      parseFallback: true,
      totalScore: null,
      maxScore: safeMax,
      level: '原始文本评语',
      rubricMatches: [],
      strengths: [],
      improvements: ['当前模型未严格按 JSON 格式返回，已保留完整原始评语供参考。'],
      rewrittenSample: '',
      rawText: String(rawText || ''),
    };
  }

  const validStatuses = new Set(['hit', 'partial', 'miss']);
  const rubricMatches = Array.isArray(parsedObj.rubricMatches)
    ? parsedObj.rubricMatches.map((r) => ({
        point: String(r?.point || '').trim(),
        status: validStatuses.has(r?.status) ? r.status : 'partial',
        score: Number.isFinite(Number(r?.score)) ? Math.max(0, Math.round(Number(r.score) * 10) / 10) : 0,
        comment: String(r?.comment || '').trim(),
      }))
    : [];

  let totalScore = Number(parsedObj.totalScore);
  if (!Number.isFinite(totalScore)) {
    totalScore = rubricMatches.reduce((sum, r) => sum + r.score, 0);
  }
  totalScore = Math.max(0, Math.min(safeMax, Math.round(totalScore * 10) / 10));

  const toStringArray = (val) =>
    Array.isArray(val) ? val.map((x) => String(x || '').trim()).filter(Boolean) : typeof val === 'string' && val.trim() ? [val.trim()] : [];

  return {
    parseFallback: false,
    totalScore,
    maxScore: safeMax,
    level: String(parsedObj.level || '').trim() || '已完成批改',
    rubricMatches,
    strengths: toStringArray(parsedObj.strengths),
    improvements: toStringArray(parsedObj.improvements),
    rewrittenSample: String(parsedObj.rewrittenSample || '').trim(),
    rawText: String(rawText || ''),
  };
}

function buildShenlunUserPrompt({ task, materialSummary, userAnswer }) {
  const answerText = String(userAnswer || '').trim();
  const charCount = answerText.replace(/\s+/g, '').length;
  const rubricLines =
    Array.isArray(task?.rubric) && task.rubric.length > 0
      ? task.rubric
          .map((r, i) => {
            const kws = Array.isArray(r.keywords) && r.keywords.length > 0 ? `（关键词：${r.keywords.join('、')}）` : '';
            return `${i + 1}. ${r.point} [${r.score}分]${kws}`;
          })
          .join('\n')
      : '（本题未提供预设采分点，请依据题干要求与给定材料摘要自行提炼核心要点并按总分严格打分）';

  return [
    `【题目与作答要求】`,
    `题目标题：${task?.label || ''} ${task?.title || ''}`.trim(),
    `满分：${task?.score || 0} 分`,
    `字数要求：${task?.limitText || '未注明'}`,
    `完整题干：${task?.prompt || ''}`,
    task?.requirements ? `具体要求：${task.requirements}` : '',
    '',
    `【给定材料摘要】`,
    materialSummary || '（未附加材料摘要，请结合题干和参考采分点批改）',
    '',
    `【参考采分点清单】`,
    rubricLines,
    '',
    `【考生作答】（实际字数：${charCount} 字）`,
    answerText,
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

/**
 * BYOK 申论 AI 批改（支持流式回调与结构化容错）
 * @param {object} config
 * @param {{
 *   task: object,
 *   materialSummary?: string,
 *   userAnswer: string,
 *   onChunk?: (deltaText: string, fullText: string) => void,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number,
 *   signal?: AbortSignal
 * }} payload
 */
export async function gradeShenlunWithAI(config, payload = {}) {
  const validation = validateByokConfig(config);
  if (!validation.valid) {
    const err = new Error(validation.errors[0]);
    err.errorType = 'INVALID_CONFIG';
    err.hint = validation.errors[0];
    throw err;
  }

  const {
    task,
    materialSummary = '',
    userAnswer = '',
    onChunk,
    customFetch,
    fetchImpl: providedFetch,
    signal,
  } = payload;
  const fetchImpl = customFetch || providedFetch || (await resolveDefaultFetch());
  if (!String(userAnswer || '').trim()) {
    const err = new Error('作答内容为空，请先输入申论答案后再调用 AI 批改');
    err.errorType = 'EMPTY_ANSWER';
    err.hint = err.message;
    throw err;
  }

  const { resolved } = validation;
  const wantStream = typeof onChunk === 'function';
  const effectiveMaxTokens = normalizeMaxTokens(payload.maxTokens ?? resolved.maxTokens);
  const timeoutMs = payload.timeoutMs || config?.timeoutMs || 120000;
  const userPrompt = buildShenlunUserPrompt({ task, materialSummary, userAnswer });

  const spec = buildRequestSpec(resolved, {
    systemPrompt: SHENLUN_SYSTEM_PROMPT,
    userPrompt,
    temperature: 0.2,
    maxTokens: effectiveMaxTokens,
    stream: wantStream,
    jsonMode: resolved.protocol === 'gemini',
  });

  let response;
  try {
    const res = await executeWithTimeout(
      fetchImpl,
      spec.url,
      {
        method: 'POST',
        headers: spec.headers,
        body: JSON.stringify(spec.body),
      },
      timeoutMs,
      signal
    );
    response = res.response;
  } catch (err) {
    const classified = classifyFetchException(err, Boolean(err?._timedOut), Boolean(err?._userAborted));
    const wrapped = new Error(classified.hint);
    wrapped.errorType = classified.errorType;
    wrapped.hint = classified.hint;
    throw wrapped;
  }

  if (!response.ok) {
    let bodyText = '';
    try {
      bodyText = await response.text();
    } catch {
      // ignore
    }
    const classified = classifyHttpError(response.status, bodyText);
    const err = new Error(classified.hint);
    err.errorType = classified.errorType;
    err.status = response.status;
    err.hint = classified.hint;
    throw err;
  }

  let rawText = '';
  let finishReason = '';
  let sawReasoning = false;
  const contentType = response.headers?.get?.('content-type') || '';
  if (wantStream && (contentType.includes('text/event-stream') || response.body?.getReader)) {
    // 若服务端实际返回 JSON 而非 SSE，平滑降级读取
    if (contentType.includes('application/json')) {
      const json = await response.json();
      const extracted = extractNonStreamMeta(json, resolved.protocol);
      rawText = extracted.text;
      finishReason = extracted.finishReason;
      sawReasoning = extracted.sawReasoning;
      if (rawText) onChunk(rawText, rawText);
    } else {
      const streamRes = await readSseStream(response, resolved.protocol, onChunk);
      rawText = streamRes.fullText;
      finishReason = streamRes.finishReason;
      sawReasoning = streamRes.sawReasoning;
    }
  } else {
    const json = await response.json();
    const extracted = extractNonStreamMeta(json, resolved.protocol);
    rawText = extracted.text;
    finishReason = extracted.finishReason;
    sawReasoning = extracted.sawReasoning;
    if (wantStream && rawText) {
      onChunk(rawText, rawText);
    }
  }

  if (!String(rawText || '').trim()) {
    const isLengthTruncated = finishReason === 'length' || finishReason === 'MAX_TOKENS';
    const hint = isLengthTruncated
      ? `模型输出被 maxTokens（${effectiveMaxTokens}）截断，正文为空${sawReasoning ? '（思考过程已耗尽全部额度）' : ''}。请在「设置」中调大「最大输出 Token（maxTokens）」后重试，或改用非推理模型。`
      : sawReasoning
        ? `模型仅返回了思考过程，未输出正文内容（可能受 maxTokens=${effectiveMaxTokens} 限制或被中途截断）。请在「设置」中调大「最大输出 Token（maxTokens）」后重试。`
        : '接口返回成功（HTTP 200），但未解析到有效正文内容。若使用推理模型（如 deepseek-flash / R1），请在「设置」中调大 maxTokens 后重试；或检查接口返回格式。';
    const err = new Error(hint);
    err.errorType = isLengthTruncated ? 'TRUNCATED_EMPTY' : 'EMPTY_RESPONSE';
    err.hint = hint;
    throw err;
  }

  const parsedObj = extractJsonFromLLMText(rawText);
  return normalizeGradeResult(parsedObj, task?.score || 100, rawText);
}
