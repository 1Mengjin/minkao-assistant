/**
 * 省考刷题平台 - 多省数据注册与路由引擎
 * 纯框架无关 ES Module，兼容浏览器与 Node.js
 *
 * 职责：
 * 1. 加载并规范化 app/public/data/provinces.json 多省注册表
 * 2. 提供默认省份解析、按省解析数据 URL、地市列表与默认模块权重等纯函数工具
 * 3. 在网络异常或旧环境缺少 provinces.json 时优雅回退至默认福建配置，零破坏兼容
 */

import { DEFAULT_XINGCE_SECTIONS } from './schema.js';

export const DEFAULT_PROVINCE_ID = 'fujian';
export const PROVINCES_INDEX_PATH = 'data/provinces.json';

const CAPABILITY_BY_DATA_KEY = Object.freeze({
  kaoqing: 'hasKaoqing',
  trends: 'hasTrends',
  papersIndex: 'hasPapers',
  banksIndex: 'hasBanks',
});

const SHORTHAND_CAPABILITY_MAP = Object.freeze({
  kaoqing: 'hasKaoqing',
  trends: 'hasTrends',
  papers: 'hasPapers',
  papersIndex: 'hasPapers',
  banks: 'hasBanks',
  banksIndex: 'hasBanks',
});

const DEFAULT_MODULE_WEIGHTS = Object.freeze(
  DEFAULT_XINGCE_SECTIONS.map((sec) =>
    Object.freeze({
      id: sec.id,
      name: sec.name,
      count: sec.count,
      weight: sec.weight,
      gainPerQ: sec.id === 'sec6' ? 1.07 : sec.weight,
      difficulty: sec.difficulty,
    })
  )
);

/** @typedef {{ id: string, name: string, count: number, weight: number, gainPerQ: number, difficulty: string }} ModuleWeight */
/**
 * @typedef {{
 *   totalScale: number,
 *   convertedScale: number,
 *   scaleDivisor: number,
 *   passLine200: number | null,
 *   passLineXingce: number | null,
 *   passLineLabel: string,
 *   defaultShenlunAssumed: number,
 *   note: string,
 *   moduleWeights: ModuleWeight[],
 * }} ProvinceScoreRule
 */
/**
 * @typedef {{
 *   hasKaoqing: boolean,
 *   hasTrends: boolean,
 *   hasPapers: boolean,
 *   hasBanks: boolean,
 * }} ProvinceCapabilities
 */
/**
 * @typedef {{
 *   kaoqing: string | null,
 *   trends: string | null,
 *   papersIndex: string | null,
 *   banksIndex: string | null,
 * }} ProvinceDataPaths
 */
/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   shortName: string,
 *   examSystem: string,
 *   defaultCity: string,
 *   cities: string[],
 *   scoreRule: ProvinceScoreRule,
 *   capabilities: ProvinceCapabilities,
 *   dataPaths: ProvinceDataPaths,
 * }} ProvinceConfig
 */
/**
 * @typedef {{
 *   version: string,
 *   updatedAt: string,
 *   defaultProvinceId: string,
 *   provinces: ProvinceConfig[],
 * }} ProvincesIndex
 */

export const DEFAULT_FUJIAN_PROVINCE = Object.freeze({
  id: 'fujian',
  name: '福建省',
  shortName: '福建',
  examSystem: '全国多省联考（福建卷）',
  defaultCity: '福州',
  cities: Object.freeze([
    '省直',
    '福州',
    '厦门',
    '泉州',
    '漳州',
    '莆田',
    '龙岩',
    '三明',
    '南平',
    '宁德',
    '平潭',
  ]),
  scoreRule: Object.freeze({
    totalScale: 200,
    convertedScale: 100,
    scaleDivisor: 2,
    passLine200: 105,
    passLineXingce: 50,
    passLineLabel: 'A类公共科目合格线',
    defaultShenlunAssumed: 65,
    note: '福建省考A类笔试按（行测+申论）200分制统计，最终成绩=笔试总分÷2+面试成绩；页面同时支持200分制与折算100分制双口径对照。2026年福建A类省考合格线为公共科目总分≥105分且行测≥50分。',
    moduleWeights: DEFAULT_MODULE_WEIGHTS,
  }),
  capabilities: Object.freeze({
    hasKaoqing: true,
    hasTrends: true,
    hasPapers: true,
    hasBanks: true,
  }),
  dataPaths: Object.freeze({
    kaoqing: 'data/fujian/kaoqing.json',
    trends: 'data/fujian/exam_trends.json',
    papersIndex: 'data/papers/index.json',
    banksIndex: 'data/banks/index.json',
    packManifest: 'data/provinces/fujian/pack-manifest.json',
  }),
  packMeta: null,
});

export const DEFAULT_PROVINCES_INDEX = Object.freeze({
  version: '1.0',
  updatedAt: '2026-12-30',
  defaultProvinceId: DEFAULT_PROVINCE_ID,
  provinces: Object.freeze([DEFAULT_FUJIAN_PROVINCE]),
});

function toNonEmptyString(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed || fallback;
}

function toFiniteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeModuleWeights(rawWeights) {
  if (!Array.isArray(rawWeights) || rawWeights.length === 0) {
    return DEFAULT_MODULE_WEIGHTS.map((m) => ({ ...m }));
  }
  const normalized = [];
  for (const item of rawWeights) {
    if (!item || typeof item !== 'object') continue;
    const id = toNonEmptyString(item.id);
    const name = toNonEmptyString(item.name);
    const weight = toFiniteNumber(item.weight, toFiniteNumber(item.gainPerQ, null));
    if (!id || !name || weight === null || weight <= 0) continue;
    const gainPerQ = toFiniteNumber(item.gainPerQ, weight);
    const count = toFiniteNumber(item.count, 15);
    normalized.push({
      id,
      name,
      count: count > 0 ? count : 15,
      weight,
      gainPerQ: gainPerQ > 0 ? gainPerQ : weight,
      difficulty: toNonEmptyString(item.difficulty, '中'),
    });
  }
  return normalized.length > 0 ? normalized : DEFAULT_MODULE_WEIGHTS.map((m) => ({ ...m }));
}

function normalizeScoreRule(rawRule) {
  const src = rawRule && typeof rawRule === 'object' ? rawRule : {};
  const totalScale = toFiniteNumber(src.totalScale, 200);
  const convertedScale = toFiniteNumber(src.convertedScale, 100);
  const safeTotal = totalScale > 0 ? totalScale : 200;
  const safeConverted = convertedScale > 0 ? convertedScale : 100;
  const rawDivisor = toFiniteNumber(src.scaleDivisor, safeTotal / safeConverted);
  const scaleDivisor = rawDivisor > 0 ? rawDivisor : safeTotal / safeConverted;

  const passLine200 = toFiniteNumber(src.passLine200 ?? src.passLine, null);
  const passLineXingce = toFiniteNumber(src.passLineXingce, null);
  const defaultShenlunAssumed = toFiniteNumber(src.defaultShenlunAssumed, 65);

  return {
    totalScale: safeTotal,
    convertedScale: safeConverted,
    scaleDivisor,
    passLine200: passLine200 !== null && passLine200 > 0 ? passLine200 : null,
    passLineXingce: passLineXingce !== null && passLineXingce > 0 ? passLineXingce : null,
    passLineLabel: toNonEmptyString(src.passLineLabel, '公共科目合格线'),
    defaultShenlunAssumed: defaultShenlunAssumed >= 0 && defaultShenlunAssumed <= 100 ? defaultShenlunAssumed : 65,
    note: toNonEmptyString(src.note, ''),
    moduleWeights: normalizeModuleWeights(src.moduleWeights),
  };
}

function normalizeUniqueStrings(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const text = toNonEmptyString(item);
    if (text && !seen.has(text)) {
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}

/**
 * 将相对 public/ 的数据路径转换为可直接 fetch 的 URL
 * @param {string | null | undefined} filePath
 * @param {string} [basePrefix='./']
 * @returns {string | null}
 */
export function resolveDataUrl(filePath, basePrefix = './') {
  const raw = toNonEmptyString(filePath);
  if (!raw) return null;
  if (/^(?:https?:\/\/|data:|\.\/|\/)/i.test(raw)) {
    return raw;
  }
  const prefix = typeof basePrefix === 'string' && basePrefix.length > 0 ? basePrefix : './';
  const normalizedPrefix = prefix.endsWith('/') ? prefix : `${prefix}/`;
  return `${normalizedPrefix}${raw.replace(/^\/+/, '')}`;
}

function normalizePackMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return null;
  const version = toNonEmptyString(rawMeta.version);
  if (!version) return null;
  const totalFiles = toFiniteNumber(rawMeta.totalFiles, 0);
  const totalBytes = toFiniteNumber(rawMeta.totalBytes, 0);
  const paperCount = toFiniteNumber(rawMeta.paperCount, 0);
  const assetCount = toFiniteNumber(rawMeta.assetCount, 0);
  return {
    version,
    totalFiles: totalFiles >= 0 ? Math.round(totalFiles) : 0,
    totalBytes: totalBytes >= 0 ? Math.round(totalBytes) : 0,
    paperCount: paperCount >= 0 ? Math.round(paperCount) : 0,
    assetCount: assetCount >= 0 ? Math.round(assetCount) : 0,
  };
}

/**
 * 规范化单个省份注册条目；非法条目返回 null
 * @param {unknown} raw
 * @returns {ProvinceConfig | null}
 */
export function normalizeProvinceEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = toNonEmptyString(raw.id).toLowerCase();
  const name = toNonEmptyString(raw.name);
  if (!id || !name) return null;

  const shortName = toNonEmptyString(raw.shortName, name.replace(/(?:省|市|自治区|特别行政区)$/, '') || name);
  const cities = normalizeUniqueStrings(raw.cities);
  const defaultCityRaw = toNonEmptyString(raw.defaultCity);
  const defaultCity =
    defaultCityRaw && (cities.length === 0 || cities.includes(defaultCityRaw))
      ? defaultCityRaw
      : cities[0] || '';

  const rawPaths = raw.dataPaths && typeof raw.dataPaths === 'object' ? raw.dataPaths : {};
  const dataPaths = {
    kaoqing: toNonEmptyString(rawPaths.kaoqing, null) || null,
    trends: toNonEmptyString(rawPaths.trends, null) || null,
    papersIndex: toNonEmptyString(rawPaths.papersIndex, null) || null,
    banksIndex: toNonEmptyString(rawPaths.banksIndex, null) || null,
    packManifest: toNonEmptyString(rawPaths.packManifest, null) || null,
  };

  const rawCaps = raw.capabilities && typeof raw.capabilities === 'object' ? raw.capabilities : {};
  const capabilities = {
    hasKaoqing: Boolean(rawCaps.hasKaoqing && dataPaths.kaoqing),
    hasTrends: Boolean(rawCaps.hasTrends && dataPaths.trends),
    hasPapers: Boolean(rawCaps.hasPapers && dataPaths.papersIndex),
    hasBanks: Boolean(rawCaps.hasBanks && dataPaths.banksIndex),
  };

  const hasPack = capabilities.hasPapers || capabilities.hasBanks;
  if (!hasPack) {
    dataPaths.packManifest = null;
  }

  return {
    id,
    name,
    shortName,
    examSystem: toNonEmptyString(raw.examSystem, `${shortName}省考`),
    defaultCity,
    cities,
    scoreRule: normalizeScoreRule(raw.scoreRule),
    capabilities,
    dataPaths,
    packMeta: hasPack ? normalizePackMeta(raw.packMeta) : null,
  };
}

/**
 * 规范化多省注册表 provinces.json；无有效省份时自动回退至默认福建配置
 * @param {unknown} rawIndex
 * @returns {ProvincesIndex}
 */
export function normalizeProvincesIndex(rawIndex) {
  const src = rawIndex && typeof rawIndex === 'object' && !Array.isArray(rawIndex) ? rawIndex : null;
  const rawList = Array.isArray(src?.provinces) ? src.provinces : [];

  const seenIds = new Set();
  const provinces = [];
  for (const item of rawList) {
    const normalized = normalizeProvinceEntry(item);
    if (!normalized || seenIds.has(normalized.id)) continue;
    seenIds.add(normalized.id);
    provinces.push(normalized);
  }

  if (provinces.length === 0) {
    return {
      version: DEFAULT_PROVINCES_INDEX.version,
      updatedAt: DEFAULT_PROVINCES_INDEX.updatedAt,
      defaultProvinceId: DEFAULT_PROVINCE_ID,
      provinces: [normalizeProvinceEntry(DEFAULT_FUJIAN_PROVINCE)],
    };
  }

  const candidateDefault = toNonEmptyString(src?.defaultProvinceId).toLowerCase();
  const defaultProvinceId = seenIds.has(candidateDefault) ? candidateDefault : provinces[0].id;

  return {
    version: toNonEmptyString(src?.version, '1.0'),
    updatedAt: toNonEmptyString(src?.updatedAt, ''),
    defaultProvinceId,
    provinces,
  };
}

/**
 * 异步加载多省注册索引（支持注入 fetchImpl 以便 Node 单元测试）
 * @param {{ url?: string, basePrefix?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ ok: boolean, index: ProvincesIndex, fromFallback: boolean, error: string | null }>}
 */
export async function loadProvincesIndex(options = {}) {
  const fetchFn = typeof options.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  const targetUrl = options.url || resolveDataUrl(PROVINCES_INDEX_PATH, options.basePrefix || './');

  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      index: normalizeProvincesIndex(DEFAULT_PROVINCES_INDEX),
      fromFallback: true,
      error: '当前运行环境不支持 fetch',
    };
  }

  try {
    const response = await fetchFn(targetUrl);
    if (!response || !response.ok) {
      throw new Error(`HTTP ${response?.status ?? 'ERR'}`);
    }
    const rawJson = await response.json();
    const index = normalizeProvincesIndex(rawJson);
    return {
      ok: true,
      index,
      fromFallback: false,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      index: normalizeProvincesIndex(DEFAULT_PROVINCES_INDEX),
      fromFallback: true,
      error: err?.message || '读取多省配置失败',
    };
  }
}

/**
 * 获取省份列表
 * @param {ProvincesIndex | null | undefined} index
 * @returns {ProvinceConfig[]}
 */
export function listProvinces(index) {
  const normalized = index && Array.isArray(index.provinces) && index.provinces.length > 0
    ? index
    : normalizeProvincesIndex(index);
  return normalized.provinces;
}

/**
 * 解析默认省份 ID
 * @param {ProvincesIndex | null | undefined} index
 * @returns {string}
 */
export function getDefaultProvinceId(index) {
  const normalized = normalizeProvincesIndex(index);
  return normalized.defaultProvinceId;
}

/**
 * 按 ID 查找省份配置（不区分大小写）
 * @param {ProvincesIndex | null | undefined} index
 * @param {string | null | undefined} provinceId
 * @returns {ProvinceConfig | null}
 */
export function getProvinceById(index, provinceId) {
  const id = toNonEmptyString(provinceId).toLowerCase();
  if (!id) return null;
  const provinces = listProvinces(index);
  return provinces.find((p) => String(p?.id || '').toLowerCase() === id) || null;
}

/**
 * 解析当前生效的省份配置（优先 preferredProvinceId，缺失时回退 defaultProvinceId -> 首省）
 * @param {ProvincesIndex | null | undefined} index
 * @param {string | null | undefined} [preferredProvinceId]
 * @returns {ProvinceConfig}
 */
export function resolveActiveProvince(index, preferredProvinceId) {
  const normalized = normalizeProvincesIndex(index);
  const direct = getProvinceById(normalized, preferredProvinceId);
  if (direct) return direct;
  const fallback = getProvinceById(normalized, normalized.defaultProvinceId);
  return fallback || normalized.provinces[0];
}

/**
 * 判断省份是否具备指定能力
 * @param {ProvinceConfig | null | undefined} province
 * @param {'hasKaoqing'|'hasTrends'|'hasPapers'|'hasBanks'|'kaoqing'|'trends'|'papers'|'papersIndex'|'banks'|'banksIndex'} capabilityKey
 * @returns {boolean}
 */
export function hasProvinceCapability(province, capabilityKey) {
  if (!province || typeof province !== 'object') return false;
  const capKey = SHORTHAND_CAPABILITY_MAP[capabilityKey] || capabilityKey;
  return Boolean(province.capabilities?.[capKey]);
}

/**
 * 按省份配置解析相对数据路径（未启用对应能力时默认返回 null）
 * @param {ProvinceConfig | null | undefined} province
 * @param {'kaoqing' | 'trends' | 'papersIndex' | 'banksIndex' | 'packManifest'} dataKey
 * @param {{ respectCapability?: boolean }} [options]
 * @returns {string | null}
 */
export function resolveProvinceDataPath(province, dataKey, options = {}) {
  if (!province || typeof province !== 'object') return null;
  const respectCapability = options.respectCapability !== false;
  if (respectCapability) {
    if (dataKey === 'packManifest') {
      if (!province.capabilities?.hasPapers && !province.capabilities?.hasBanks) {
        return null;
      }
    } else {
      const capKey = CAPABILITY_BY_DATA_KEY[dataKey];
      if (capKey && !province.capabilities?.[capKey]) {
        return null;
      }
    }
  }
  const relPath = toNonEmptyString(province.dataPaths?.[dataKey]);
  return relPath || null;
}

/**
 * 获取省份离线题库包摘要元数据（无题库时返回 null）
 * @param {ProvinceConfig | null | undefined} province
 * @returns {{ version: string, totalFiles: number, totalBytes: number, paperCount: number, assetCount: number } | null}
 */
export function getProvincePackMeta(province) {
  if (!province || typeof province !== 'object') return null;
  if (!province.capabilities?.hasPapers && !province.capabilities?.hasBanks) return null;
  return normalizePackMeta(province.packMeta);
}

/**
 * 按省份配置解析可 fetch 的数据 URL
 * @param {ProvinceConfig | null | undefined} province
 * @param {'kaoqing' | 'trends' | 'papersIndex' | 'banksIndex'} dataKey
 * @param {{ basePrefix?: string, respectCapability?: boolean }} [options]
 * @returns {string | null}
 */
export function resolveProvinceDataUrl(province, dataKey, options = {}) {
  const relPath = resolveProvinceDataPath(province, dataKey, options);
  return relPath ? resolveDataUrl(relPath, options.basePrefix || './') : null;
}

/**
 * 基于注册索引与省份 ID 一步解析数据 URL
 * @param {ProvincesIndex | null | undefined} index
 * @param {string | null | undefined} provinceId
 * @param {'kaoqing' | 'trends' | 'papersIndex' | 'banksIndex'} dataKey
 * @param {{ basePrefix?: string, respectCapability?: boolean }} [options]
 * @returns {string | null}
 */
export function getProvinceDataUrl(index, provinceId, dataKey, options = {}) {
  const province = resolveActiveProvince(index, provinceId);
  return resolveProvinceDataUrl(province, dataKey, options);
}

function isKaoqingMatchingProvince(province, kaoqingData) {
  if (!kaoqingData || typeof kaoqingData !== 'object') return false;
  const kPid = toNonEmptyString(kaoqingData.provinceId).toLowerCase();
  const pId = toNonEmptyString(province?.id).toLowerCase();
  if (kPid && pId && kPid !== pId) return false;
  return true;
}

/**
 * 获取省份地市列表（优先取同省考情包 cityStats 顺序，缺失或跨省不匹配时回退省份注册表 cities）
 * @param {ProvinceConfig | null | undefined} province
 * @param {object | null} [kaoqingData]
 * @param {{ includeAll?: boolean, allLabel?: string }} [options]
 * @returns {string[]}
 */
export function getProvinceCities(province, kaoqingData = null, options = {}) {
  const usableKaoqing = isKaoqingMatchingProvince(province, kaoqingData) ? kaoqingData : null;
  const fromKaoqing = Array.isArray(usableKaoqing?.cityStats)
    ? normalizeUniqueStrings(usableKaoqing.cityStats.map((c) => c?.city))
    : [];
  const baseCities = fromKaoqing.length > 0 ? fromKaoqing : normalizeUniqueStrings(province?.cities);

  if (options.includeAll) {
    const allLabel = toNonEmptyString(options.allLabel, '全部');
    return [allLabel, ...baseCities.filter((c) => c !== allLabel)];
  }
  return baseCities;
}

/**
 * 获取省份默认推荐地市（供设置页/考情页初始值使用）
 * @param {ProvinceConfig | null | undefined} province
 * @param {object | null} [kaoqingData]
 * @returns {string}
 */
export function getProvinceDefaultCity(province, kaoqingData = null) {
  const cities = getProvinceCities(province, kaoqingData);
  const preferred = toNonEmptyString(province?.defaultCity);
  if (preferred && (cities.length === 0 || cities.includes(preferred))) {
    return preferred;
  }
  return cities[0] || '全部';
}

/**
 * 获取省份计分与合格线规则（考情包字段优先于省份注册表默认值）
 * @param {ProvinceConfig | null | undefined} province
 * @param {object | null} [kaoqingData]
 * @returns {ProvinceScoreRule}
 */
export function getProvinceScoreRule(province, kaoqingData = null) {
  const usableKaoqing = isKaoqingMatchingProvince(province, kaoqingData) ? kaoqingData : null;
  const merged = {
    ...(province?.scoreRule && typeof province.scoreRule === 'object' ? province.scoreRule : {}),
    ...(usableKaoqing?.scoreRule && typeof usableKaoqing.scoreRule === 'object' ? usableKaoqing.scoreRule : {}),
  };
  if (
    (!Array.isArray(merged.moduleWeights) || merged.moduleWeights.length === 0) &&
    Array.isArray(usableKaoqing?.moduleWeights) &&
    usableKaoqing.moduleWeights.length > 0
  ) {
    merged.moduleWeights = usableKaoqing.moduleWeights;
  }
  return normalizeScoreRule(merged);
}

/**
 * 获取省份默认行测模块权重配置（考情包优先 -> 省份配置 -> 标准六模块默认值）
 * @param {ProvinceConfig | null | undefined} province
 * @param {object | null} [kaoqingData]
 * @returns {ModuleWeight[]}
 */
export function getProvinceModuleWeights(province, kaoqingData = null) {
  return getProvinceScoreRule(province, kaoqingData).moduleWeights;
}

/**
 * 判断试卷元数据是否归属指定省份
 * @param {object | null | undefined} paperMeta
 * @param {ProvinceConfig | null | undefined} province
 * @returns {boolean}
 */
export function matchesProvincePaper(paperMeta, province) {
  if (!paperMeta || !province) return false;
  const paperPid = toNonEmptyString(paperMeta.provinceId).toLowerCase();
  if (paperPid) {
    return paperPid === province.id;
  }
  const paperProv = toNonEmptyString(paperMeta.province);
  if (!paperProv) return false;
  return paperProv === province.shortName || paperProv === province.name;
}
