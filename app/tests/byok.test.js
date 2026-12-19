import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PROVIDERS,
  CLOUDFLARE_WORKER_TEMPLATE,
  validateByokConfig,
  maskApiKey,
  testConnection,
  extractJsonFromLLMText,
  gradeShenlunWithAI,
} from '../src/core/byok.js';

function createSseResponse(chunks) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8' },
  });
}

test('PROVIDERS 覆盖全部主流服务商与 Cloudflare Worker 中转模板', () => {
  const ids = PROVIDERS.map((p) => p.id);
  for (const required of ['deepseek', 'siliconflow', 'dashscope', 'openai', 'gemini', 'ollama', 'custom']) {
    assert.ok(ids.includes(required), `缺少服务商预设: ${required}`);
  }
  assert.ok(CLOUDFLARE_WORKER_TEMPLATE.includes('ALLOW_HOSTS'));
  assert.equal(maskApiKey('sk-1234567890abcdef'), 'sk-1...cdef');
});

test('validateByokConfig 实时表单校验规则', () => {
  const missingKey = validateByokConfig({ providerId: 'deepseek', apiKey: '' });
  assert.equal(missingKey.valid, false);
  assert.ok(missingKey.errors.some((e) => e.includes('API Key')));

  const spaceKey = validateByokConfig({ providerId: 'deepseek', apiKey: 'sk-abc def' });
  assert.equal(spaceKey.valid, false);
  assert.ok(spaceKey.errors.some((e) => e.includes('空格')));

  const ollamaNoKey = validateByokConfig({ providerId: 'ollama', apiKey: '' });
  assert.equal(ollamaNoKey.valid, true);

  const badUrl = validateByokConfig({ providerId: 'custom', baseUrl: 'ftp://invalid', model: 'm1' });
  assert.equal(badUrl.valid, false);

  const badMaxTokens = validateByokConfig({ providerId: 'deepseek', apiKey: 'sk-ok', maxTokens: 100 });
  assert.equal(badMaxTokens.valid, false);
  assert.ok(badMaxTokens.errors.some((e) => e.includes('maxTokens')));

  const validMaxTokens = validateByokConfig({ providerId: 'deepseek', apiKey: 'sk-ok', maxTokens: 32768 });
  assert.equal(validMaxTokens.valid, true);
  assert.equal(validMaxTokens.resolved.maxTokens, 32768);
});

test('testConnection 正常连通（OpenAI 兼容 & Gemini 请求头鉴权）与精准错误分类', async () => {
  // 1) OpenAI 兼容成功
  let capturedUrl = '';
  let capturedHeaders = null;
  const okOpenAI = await testConnection(
    { providerId: 'deepseek', apiKey: 'sk-test-1234', model: 'deepseek-chat' },
    {
      customFetch: async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    }
  );
  assert.equal(okOpenAI.ok, true);
  assert.equal(capturedUrl, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(capturedHeaders.Authorization, 'Bearer sk-test-1234');

  // 2) Gemini 原生协议：确认使用 x-goog-api-key 而非 URL ?key=
  let geminiUrl = '';
  let geminiHeaders = null;
  const okGemini = await testConnection(
    { providerId: 'gemini', apiKey: 'AIza-secret', model: 'gemini-2.5-flash' },
    {
      customFetch: async (url, init) => {
        geminiUrl = url;
        geminiHeaders = init.headers;
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    }
  );
  assert.equal(okGemini.ok, true);
  assert.ok(!geminiUrl.includes('AIza-secret'), 'Gemini 密钥不应出现在 URL query 中');
  assert.equal(geminiHeaders['x-goog-api-key'], 'AIza-secret');

  // 3) 401 鉴权失败
  const err401 = await testConnection(
    { providerId: 'deepseek', apiKey: 'sk-bad' },
    { customFetch: async () => new Response('Unauthorized', { status: 401 }) }
  );
  assert.equal(err401.ok, false);
  assert.equal(err401.errorType, 'AUTH_401');

  // 4) 429 限流
  const err429 = await testConnection(
    { providerId: 'deepseek', apiKey: 'sk-ok' },
    { customFetch: async () => new Response('Rate limit exceeded', { status: 429 }) }
  );
  assert.equal(err429.errorType, 'RATE_LIMIT_429');

  // 5) CORS 跨域拦截（TypeError: Failed to fetch）
  const errCors = await testConnection(
    { providerId: 'deepseek', apiKey: 'sk-ok' },
    {
      customFetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    }
  );
  assert.equal(errCors.errorType, 'CORS_BLOCKED');
  assert.ok(errCors.hint.includes('Cloudflare Worker'));

  // 6) 超时
  const errTimeout = await testConnection(
    { providerId: 'deepseek', apiKey: 'sk-ok' },
    {
      timeoutMs: 30,
      customFetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          });
        }),
    }
  );
  assert.equal(errTimeout.errorType, 'TIMEOUT');
});

test('extractJsonFromLLMText 四级清洗容错：剥离 <think>、Markdown 围栏与尾逗号', () => {
  const dirty = `<think>先分析一下考生作答的三个要点……</think>
下面是本次批改结果：
\`\`\`json
{
  "totalScore": 13.5,
  "maxScore": 15,
  "level": "二类上",
  "rubricMatches": [
    { "point": "要点1", "status": "hit", "score": 5, "comment": "准确", },
  ],
  "strengths": ["条理清晰"],
  "improvements": ["字数略紧"],
  "rewrittenSample": "示范段",
}
\`\`\`
希望能帮到你！`;

  const parsed = extractJsonFromLLMText(dirty);
  assert.ok(parsed);
  assert.equal(parsed.totalScore, 13.5);
  assert.equal(parsed.rubricMatches.length, 1);
  assert.equal(extractJsonFromLLMText('纯文本无JSON内容'), null);
});

test('gradeShenlunWithAI 支持流式回调、结构化解析与非 JSON 优雅降级', async () => {
  const task = {
    id: 't1',
    label: '第一题',
    title: '概括工作成效',
    score: 15,
    limitText: '不超过250字',
    prompt: '概括做法。',
    rubric: [{ id: 'r1', point: '数字赋能渔业', keywords: ['数字'], score: 15 }],
  };

  // 1) OpenAI SSE 流式返回（含 reasoning_content 干扰 + Markdown 包裹 JSON）
  const chunksReceived = [];
  const sseChunks = [
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '内部思考不应拼入JSON' } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: '```json\n{"totalScore": 12.5, "maxScore": 15, ' } }] })}\n\n`,
    `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            content:
              '"level": "二类上", "rubricMatches": [{"point":"数字赋能渔业","status":"hit","score":12.5,"comment":"命中关键词"}], "strengths":["简洁"], "improvements":["补充案例"], "rewrittenSample":"示范文本"}\n```',
          },
        },
      ],
    })}\n\n`,
    'data: [DONE]\n\n',
  ];

  const result = await gradeShenlunWithAI(
    { providerId: 'deepseek', apiKey: 'sk-ok', model: 'deepseek-chat' },
    {
      task,
      materialSummary: '福建推进数字渔业发展。',
      userAnswer: '坚持数字赋能渔业全链条发展，提升养殖效率。',
      onChunk: (delta) => chunksReceived.push(delta),
      customFetch: async () => createSseResponse(sseChunks),
    }
  );

  assert.equal(chunksReceived.length, 2);
  assert.equal(result.parseFallback, false);
  assert.equal(result.totalScore, 12.5);
  assert.equal(result.maxScore, 15);
  assert.equal(result.rubricMatches[0].status, 'hit');
  assert.equal(result.rewrittenSample, '示范文本');

  // 2) 非 JSON 纯文本降级不崩溃
  const fallbackRes = await gradeShenlunWithAI(
    { providerId: 'ollama', apiKey: '', model: 'qwen2.5:7b' },
    {
      task,
      userAnswer: '考生作答内容',
      customFetch: async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: '整体不错，给11分。' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    }
  );
  assert.equal(fallbackRes.parseFallback, true);
  assert.equal(fallbackRes.totalScore, null);
  assert.ok(fallbackRes.rawText.includes('整体不错'));
});

test('gradeShenlunWithAI 正确透传 maxTokens、拦截思考耗尽空响应并兼容非标准 content-type', async () => {
  const task = {
    id: 't2',
    label: '第二题',
    title: '综合分析',
    score: 15,
    prompt: '谈谈理解。',
    rubric: [],
  };

  // 1) 默认 max_tokens 为 16384，支持自定义覆盖
  let capturedBodies = [];
  for (const cfg of [
    { providerId: 'deepseek', apiKey: 'sk-ok', model: 'deepseek-flash' },
    { providerId: 'deepseek', apiKey: 'sk-ok', model: 'deepseek-flash', maxTokens: 32768 },
  ]) {
    await gradeShenlunWithAI(cfg, {
      task,
      userAnswer: '作答测试',
      customFetch: async (_url, init) => {
        capturedBodies.push(JSON.parse(init.body));
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"totalScore": 12, "maxScore": 15}' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    });
  }
  assert.equal(capturedBodies[0].max_tokens, 16384);
  assert.equal(capturedBodies[1].max_tokens, 32768);

  // 2) 推理耗尽 maxTokens 导致正文为空 -> 明确抛出 TRUNCATED_EMPTY
  await assert.rejects(
    () =>
      gradeShenlunWithAI(
        { providerId: 'deepseek', apiKey: 'sk-ok', model: 'deepseek-flash', maxTokens: 2048 },
        {
          task,
          userAnswer: '作答测试',
          onChunk: () => {},
          customFetch: async () =>
            createSseResponse([
              `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '思考中...' } }] })}\n\n`,
              `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\n`,
              'data: [DONE]\n\n',
            ]),
        }
      ),
    (err) => err.errorType === 'TRUNCATED_EMPTY' && err.hint.includes('2048') && err.hint.includes('思考')
  );

  // 3) 代理返回 text/plain 包裹的普通 JSON 时仍可解析
  const plainJsonRes = await gradeShenlunWithAI(
    { providerId: 'deepseek', apiKey: 'sk-ok', model: 'deepseek-flash' },
    {
      task,
      userAnswer: '作答测试',
      onChunk: () => {},
      customFetch: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"totalScore": 11, "maxScore": 15}' } }] }),
          { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }
        ),
    }
  );
  assert.equal(plainJsonRes.parseFallback, false);
  assert.equal(plainJsonRes.totalScore, 11);

  // 4) Gemini 跳过 thought: true 片段
  const geminiRes = await gradeShenlunWithAI(
    { providerId: 'gemini', apiKey: 'AIza-ok', model: 'gemini-2.5-flash' },
    {
      task,
      userAnswer: '作答测试',
      onChunk: () => {},
      customFetch: async () =>
        createSseResponse([
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ thought: true, text: '内部思考{假json}' }] } }] })}\n\n`,
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"totalScore": 13, "maxScore": 15}' }] }, finishReason: 'STOP' }] })}\n\n`,
        ]),
    }
  );
  assert.equal(geminiRes.parseFallback, false);
  assert.equal(geminiRes.totalScore, 13);
});
