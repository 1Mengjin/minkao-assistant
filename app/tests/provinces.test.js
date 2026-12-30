import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_PROVINCE_ID,
  DEFAULT_FUJIAN_PROVINCE,
  DEFAULT_PROVINCES_INDEX,
  resolveDataUrl,
  normalizeProvinceEntry,
  normalizeProvincesIndex,
  loadProvincesIndex,
  listProvinces,
  getDefaultProvinceId,
  getProvinceById,
  resolveActiveProvince,
  hasProvinceCapability,
  resolveProvinceDataPath,
  resolveProvinceDataUrl,
  getProvinceDataUrl,
  getProvinceCities,
  getProvinceDefaultCity,
  getProvinceScoreRule,
  getProvinceModuleWeights,
  getProvincePackMeta,
  matchesProvincePaper,
} from '../src/core/provinces.js';
import { validateProvincesIndex, validateKaoqingData } from '../src/core/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVINCES_JSON_PATH = path.resolve(__dirname, '../public/data/provinces.json');
const DATA_PUBLIC_DIR = path.resolve(__dirname, '../public');

const SAMPLE_MULTI_INDEX = {
  version: '1.0',
  updatedAt: '2026-12-30',
  defaultProvinceId: 'fujian',
  provinces: [
    DEFAULT_FUJIAN_PROVINCE,
    {
      id: 'liaoning',
      name: '辽宁省',
      shortName: '辽宁',
      examSystem: '全国多省联考（辽宁卷）',
      defaultCity: '沈阳',
      cities: ['省直', '沈阳', '大连', '鞍山'],
      scoreRule: {
        totalScale: 200,
        convertedScale: 100,
        scaleDivisor: 2,
        passLine200: 95,
        passLineXingce: 45,
        passLineLabel: '辽宁公共科目最低合格线',
        note: '200分制计分',
        moduleWeights: [
          { id: 'sec1', name: '政治理论', count: 20, weight: 0.8, gainPerQ: 0.8, difficulty: '中' },
          { id: 'sec6', name: '资料分析', count: 20, weight: 1.0, gainPerQ: 1.0, difficulty: '易提分' },
        ],
      },
      capabilities: {
        hasKaoqing: true,
        hasTrends: false,
        hasPapers: false,
        hasBanks: false,
      },
      dataPaths: {
        kaoqing: 'data/provinces/liaoning/kaoqing.json',
        trends: null,
        papersIndex: null,
        banksIndex: null,
      },
    },
  ],
};

test('真实 app/public/data/provinces.json 通过 validateProvincesIndex 校验并默认注册福建', () => {
  assert.ok(fs.existsSync(PROVINCES_JSON_PATH), '缺少 public/data/provinces.json');
  const raw = JSON.parse(fs.readFileSync(PROVINCES_JSON_PATH, 'utf-8'));
  const check = validateProvincesIndex(raw);
  assert.equal(check.valid, true, check.errors.join('; '));
  assert.equal(raw.defaultProvinceId, DEFAULT_PROVINCE_ID);

  const normalized = normalizeProvincesIndex(raw);
  const fj = getProvinceById(normalized, 'fujian');
  assert.ok(fj);
  assert.equal(fj.dataPaths.kaoqing, 'data/fujian/kaoqing.json');
  assert.equal(fj.dataPaths.trends, 'data/fujian/exam_trends.json');
  assert.equal(fj.dataPaths.papersIndex, 'data/papers/index.json');
  assert.equal(fj.dataPaths.banksIndex, 'data/banks/index.json');
  assert.equal(fj.dataPaths.packManifest, 'data/provinces/fujian/pack-manifest.json');
  assert.ok(getProvincePackMeta(fj)?.version);
  assert.equal(resolveProvinceDataUrl(fj, 'packManifest'), './data/provinces/fujian/pack-manifest.json');
  assert.equal(fj.cities.length, 11);

  // 验证已注册的辽宁省份及其真实考情与真题数据包
  const ln = getProvinceById(normalized, 'liaoning');
  assert.ok(ln, 'provinces.json 应已注册 liaoning');
  assert.equal(ln.cities.length, 15);
  assert.equal(ln.defaultCity, '沈阳');
  assert.equal(ln.capabilities.hasKaoqing, true);
  assert.equal(ln.capabilities.hasTrends, true);
  assert.equal(ln.capabilities.hasPapers, true);
  assert.equal(ln.capabilities.hasBanks, true);
  assert.equal(resolveProvinceDataUrl(ln, 'kaoqing'), './data/provinces/liaoning/kaoqing.json');
  assert.equal(resolveProvinceDataUrl(ln, 'trends'), './data/provinces/liaoning/exam_trends.json');
  assert.equal(resolveProvinceDataUrl(ln, 'papersIndex'), './data/provinces/liaoning/papers/index.json');
  assert.equal(resolveProvinceDataUrl(ln, 'banksIndex'), './data/provinces/liaoning/banks/index.json');
  assert.equal(resolveProvinceDataUrl(ln, 'packManifest'), './data/provinces/liaoning/pack-manifest.json');
  assert.ok(getProvincePackMeta(ln)?.version);

  const lnKaoqingPath = path.join(DATA_PUBLIC_DIR, ln.dataPaths.kaoqing);
  assert.ok(fs.existsSync(lnKaoqingPath), `缺失辽宁考情文件: ${lnKaoqingPath}`);
  const lnKaoqing = JSON.parse(fs.readFileSync(lnKaoqingPath, 'utf-8'));
  const lnCheck = validateKaoqingData(lnKaoqing);
  assert.equal(lnCheck.valid, true, lnCheck.errors.join('; '));
  assert.equal(lnCheck.stats.cityCount, 15);
  assert.ok(lnCheck.stats.officialScoredCount >= 600);
});

test('resolveDataUrl 规范化相对与绝对路径并安全处理空值', () => {
  assert.equal(resolveDataUrl('data/fujian/kaoqing.json'), './data/fujian/kaoqing.json');
  assert.equal(resolveDataUrl('/data/fujian/kaoqing.json'), '/data/fujian/kaoqing.json');
  assert.equal(resolveDataUrl('./data/provinces.json'), './data/provinces.json');
  assert.equal(resolveDataUrl('https://example.com/a.json'), 'https://example.com/a.json');
  assert.equal(resolveDataUrl('data/provinces/liaoning/kaoqing.json', '/sub'), '/sub/data/provinces/liaoning/kaoqing.json');
  assert.equal(resolveDataUrl(''), null);
  assert.equal(resolveDataUrl(null), null);
});

test('normalizeProvinceEntry 与 normalizeProvincesIndex 在异常输入时安全回退', () => {
  assert.equal(normalizeProvinceEntry(null), null);
  assert.equal(normalizeProvinceEntry({ id: '', name: '无ID' }), null);

  const fallback = normalizeProvincesIndex(null);
  assert.equal(fallback.defaultProvinceId, 'fujian');
  assert.equal(fallback.provinces.length, 1);

  const deduped = normalizeProvincesIndex({
    defaultProvinceId: 'unknown',
    provinces: [
      { id: 'LiaoNing', name: '辽宁省', cities: ['沈阳', '沈阳', '大连'] },
      { id: 'liaoning', name: '重复辽宁' },
    ],
  });
  assert.equal(deduped.provinces.length, 1);
  assert.equal(deduped.defaultProvinceId, 'liaoning');
  assert.equal(deduped.provinces[0].shortName, '辽宁');
  assert.deepEqual(deduped.provinces[0].cities, ['沈阳', '大连']);
  assert.equal(deduped.provinces[0].defaultCity, '沈阳');
});

test('loadProvincesIndex 支持注入 fetchImpl 并在请求失败时回退默认福建配置', async () => {
  const okRes = await loadProvincesIndex({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return SAMPLE_MULTI_INDEX;
      },
    }),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.fromFallback, false);
  assert.equal(listProvinces(okRes.index).length, 2);
  assert.equal(getDefaultProvinceId(okRes.index), 'fujian');

  const failRes = await loadProvincesIndex({
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.fromFallback, true);
  assert.equal(failRes.index.defaultProvinceId, 'fujian');
  assert.ok(failRes.error.includes('404'));
});

test('多省路由、能力守卫、地市列表、默认权重与试卷归属匹配', () => {
  const idx = normalizeProvincesIndex(SAMPLE_MULTI_INDEX);
  const ln = resolveActiveProvince(idx, 'liaoning');
  assert.equal(ln.id, 'liaoning');
  assert.equal(resolveActiveProvince(idx, 'not-exists').id, 'fujian');

  // 能力判断与 URL 解析
  assert.equal(hasProvinceCapability(ln, 'hasKaoqing'), true);
  assert.equal(hasProvinceCapability(ln, 'trends'), false);
  assert.equal(resolveProvinceDataPath(ln, 'kaoqing'), 'data/provinces/liaoning/kaoqing.json');
  assert.equal(resolveProvinceDataUrl(ln, 'kaoqing'), './data/provinces/liaoning/kaoqing.json');
  assert.equal(resolveProvinceDataUrl(ln, 'trends'), null);
  assert.equal(getProvinceDataUrl(idx, 'fujian', 'trends'), './data/fujian/exam_trends.json');

  // 地市列表与默认地市
  assert.deepEqual(getProvinceCities(ln, null, { includeAll: true }), ['全部', '省直', '沈阳', '大连', '鞍山']);
  assert.equal(getProvinceDefaultCity(ln), '沈阳');
  const citiesFromKaoqing = getProvinceCities(ln, {
    provinceId: 'liaoning',
    cityStats: [{ city: '大连' }, { city: '沈阳' }],
  });
  assert.deepEqual(citiesFromKaoqing, ['大连', '沈阳']);

  // 跨省残留 kaoqingData 不得污染当前省地市与计分规则
  const citiesCrossGuard = getProvinceCities(ln, {
    provinceId: 'fujian',
    cityStats: [{ city: '福州' }, { city: '厦门' }],
  });
  assert.deepEqual(citiesCrossGuard, ['省直', '沈阳', '大连', '鞍山']);

  // 动态计分规则与模块权重（考情包覆盖注册表）
  const rule = getProvinceScoreRule(ln, { scoreRule: { passLine200: 100 } });
  assert.equal(rule.passLine200, 100);
  assert.equal(rule.passLineXingce, 45);
  const weights = getProvinceModuleWeights(ln);
  assert.equal(weights.length, 2);
  assert.equal(weights[1].id, 'sec6');

  // 试卷归属匹配
  const fj = resolveActiveProvince(idx, 'fujian');
  assert.equal(matchesProvincePaper({ province: '福建' }, fj), true);
  assert.equal(matchesProvincePaper({ province: '福建省' }, fj), true);
  assert.equal(matchesProvincePaper({ provinceId: 'liaoning', province: '辽宁' }, ln), true);
  assert.equal(matchesProvincePaper({ province: '福建' }, ln), false);
});

test('DEFAULT_PROVINCES_INDEX 保持冻结不可变', () => {
  assert.ok(Object.isFrozen(DEFAULT_PROVINCES_INDEX));
  assert.ok(Object.isFrozen(DEFAULT_FUJIAN_PROVINCE));
});
