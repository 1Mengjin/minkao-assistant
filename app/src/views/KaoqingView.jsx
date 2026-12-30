import React, { useEffect, useMemo, useState } from 'react';
import { analyzeProvincePositioning } from '../core/analytics.js';
import {
  getProvinceCities,
  getProvinceScoreRule,
  hasProvinceCapability,
} from '../core/provinces.js';
import { CityScoreRangeChart } from '../components/Charts.jsx';
import { ExamTrendsPanel } from '../components/ExamTrendsPanel.jsx';
import {
  EmptyState,
  ErrorState,
  SegmentedTabs,
  SkeletonList,
} from '../components/UI.jsx';
import {
  IconAlert,
  IconCheck,
  IconCompass,
  IconPlus,
  IconSearch,
  IconSpark,
} from '../components/Icons.jsx';

export function KaoqingView({
  activeProvince,
  provinces = [],
  onSelectProvince,
  kaoqingData,
  loading,
  error,
  onRetry,
  latestXingceScore,
  latestShenlunScore,
  scoreOverride,
  defaultCity = '全部',
  examTrendsData,
  examTrendsLoading,
  examTrendsError,
  onRetryExamTrends,
  onStartTopicPractice,
  startingTopic = false,
  onGoShenlunPractice,
  onOpenImport,
}) {
  const provinceName = activeProvince?.shortName || '省考';
  const hasKaoqing = hasProvinceCapability(activeProvince, 'hasKaoqing');
  const hasTrends = hasProvinceCapability(activeProvince, 'hasTrends');
  const hasBanks = hasProvinceCapability(activeProvince, 'hasBanks');
  const scoreRule = useMemo(
    () => getProvinceScoreRule(activeProvince, kaoqingData),
    [activeProvince, kaoqingData]
  );

  const [subTab, setSubTab] = useState('positions'); // 'positions' | 'trends'
  const [scale, setScale] = useState('200'); // '200' | '100'
  const [shenlunInput] = useState(() =>
    typeof latestShenlunScore === 'number'
      ? latestShenlunScore
      : scoreRule.defaultShenlunAssumed || 66.5
  );
  const [manualTotal200, setManualTotal200] = useState(() => {
    const xc =
      typeof scoreOverride?.xingceScore === 'number'
        ? scoreOverride.xingceScore
        : typeof latestXingceScore === 'number'
          ? latestXingceScore
          : 68.5;
    const sl = typeof latestShenlunScore === 'number' ? latestShenlunScore : 66.5;
    return Math.round((xc + sl) * 10) / 10;
  });
  const [inputText, setInputText] = useState(() => String(manualTotal200));
  const [inputError, setInputError] = useState('');

  // 从诊断报告带入最新行测分时同步
  useEffect(() => {
    if (typeof scoreOverride?.xingceScore === 'number') {
      const nextXc = Math.round(scoreOverride.xingceScore * 10) / 10;
      const nextTotal = Math.round((nextXc + shenlunInput) * 10) / 10;
      const divisor = scoreRule.scaleDivisor || 2;
      setManualTotal200(nextTotal);
      setInputText(
        scale === '100'
          ? String(Math.round((nextTotal / divisor) * 10) / 10)
          : String(nextTotal)
      );
      setInputError('');
    }
  }, [scoreOverride, shenlunInput, scale, scoreRule.scaleDivisor]);

  // 筛选状态
  const [city, setCity] = useState(defaultCity || '全部');
  const [category, setCategory] = useState('全部');
  const [education, setEducation] = useState('全部');
  const [keyword, setKeyword] = useState('');
  const [tierFilter, setTierFilter] = useState('all');
  const [onlyOfficial, setOnlyOfficial] = useState(false);
  const [freshGradOnly, setFreshGradOnly] = useState(false);
  const [selectedPosId, setSelectedPosId] = useState(null);
  const [visibleLimit, setVisibleLimit] = useState(24);

  const cities = useMemo(
    () => getProvinceCities(activeProvince, kaoqingData, { includeAll: true }),
    [activeProvince, kaoqingData]
  );

  // 切换省份时直接重置地市与岗位筛选，彻底避免旧省地市残留
  useEffect(() => {
    setCity('全部');
    setCategory('全部');
    setEducation('全部');
    setKeyword('');
    setTierFilter('all');
    setOnlyOfficial(false);
    setFreshGradOnly(false);
    setSelectedPosId(null);
    setVisibleLimit(24);
  }, [activeProvince?.id]);

  // 地市列表更新时兜底校验当前选中地市有效性
  useEffect(() => {
    if (city !== '全部' && !cities.includes(city)) {
      setCity('全部');
    }
  }, [cities, city]);

  const categories = useMemo(() => {
    const set = new Set((kaoqingData?.positions || []).map((p) => p.category).filter(Boolean));
    return ['全部', ...Array.from(set)];
  }, [kaoqingData]);

  const divisor = scoreRule.scaleDivisor || 2;
  const totalScale = scoreRule.totalScale || 200;
  const convertedScale = scoreRule.convertedScale || 100;

  const handleScaleChange = (nextScale) => {
    setScale(nextScale);
    const displayVal =
      nextScale === '100'
        ? Math.round((manualTotal200 / divisor) * 10) / 10
        : Math.round(manualTotal200 * 10) / 10;
    setInputText(String(displayVal));
    setInputError('');
  };

  const handleSliderChange = (rawVal) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return;
    const score200 =
      scale === '100'
        ? Math.round(num * divisor * 10) / 10
        : Math.round(num * 10) / 10;
    setManualTotal200(score200);
    setInputText(String(num));
    setInputError('');
  };

  const handleDirectInput = (str) => {
    setInputText(str);
    if (!str.trim()) {
      setInputError('请输入分数');
      return;
    }
    const num = Number(str);
    const maxAllowed = scale === '100' ? convertedScale : totalScale;
    if (!Number.isFinite(num) || num < 0 || num > maxAllowed) {
      setInputError(`需在 0–${maxAllowed} 之间`);
      return;
    }
    setInputError('');
    const score200 =
      scale === '100'
        ? Math.round(num * divisor * 10) / 10
        : Math.round(num * 10) / 10;
    setManualTotal200(score200);
  };

  const result = useMemo(() => {
    if (!kaoqingData) return null;
    return analyzeProvincePositioning(kaoqingData, {
      province: activeProvince,
      scoreRule,
      totalScore200: manualTotal200,
      filters: {
        city,
        category,
        education,
        majorKeyword: keyword,
        tier: tierFilter,
        onlyOfficialScore: onlyOfficial,
        freshGradOnly,
      },
      targetPositionId: selectedPosId || undefined,
    });
  }, [
    kaoqingData,
    activeProvince,
    scoreRule,
    manualTotal200,
    city,
    category,
    education,
    keyword,
    tierFilter,
    onlyOfficial,
    freshGradOnly,
    selectedPosId,
  ]);

  const resetFilters = () => {
    setCity('全部');
    setCategory('全部');
    setEducation('全部');
    setKeyword('');
    setTierFilter('all');
    setOnlyOfficial(false);
    setFreshGradOnly(false);
    setVisibleLimit(24);
  };

  const displayScore = result
    ? scale === '100'
      ? result.score.score100
      : result.score.score200
    : 0;
  const passLine200 = result?.score?.passLine200 ?? scoreRule.passLine200;
  const passLineLabel = result?.score?.passLineLabel || scoreRule.passLineLabel || '公共科目合格线';
  const sliderMin200 =
    passLine200 !== null && passLine200 < 95
      ? Math.max(60, Math.floor((passLine200 - 10) / 10) * 10)
      : 90;
  const sliderMin = scale === '100' ? Math.round(sliderMin200 / divisor) : sliderMin200;
  const sliderMax = scale === '100' ? 85 : 170;
  const isPassLine =
    typeof result?.score?.passedLine === 'boolean'
      ? result.score.passedLine
      : passLine200 !== null
        ? (result?.score?.score200 ?? 0) >= passLine200
        : null;

  const passMarkerPct = useMemo(() => {
    if (passLine200 === null) return null;
    const passInScale = scale === '100' ? passLine200 / divisor : passLine200;
    if (passInScale < sliderMin || passInScale > sliderMax) return null;
    return ((passInScale - sliderMin) / (sliderMax - sliderMin)) * 100;
  }, [passLine200, scale, divisor, sliderMin, sliderMax]);

  const shownPositions = result ? result.positions.slice(0, visibleLimit) : [];
  const cityCount = result?.cityRankings?.length || Math.max(0, cities.length - 1);

  return (
    <div className="page-sections">
      {/* 顶栏：标题 + 可视化省份切换 + 二级 Tab */}
      <div className="stack-md">
        <div className="page-header">
          <div className="row-wrap" style={{ gap: 12 }}>
            <h1 className="page-title">{provinceName}考情与选岗</h1>
            {subTab === 'positions' && kaoqingData && result && (
              <span className="meta-text tabular">
                {kaoqingData.meta?.includedPositions || result.totalEvaluatedPositions} 岗 · 官方实测{' '}
                {kaoqingData.meta?.officialScoredCount || 0} 岗
              </span>
            )}
          </div>

          {provinces.length > 1 && onSelectProvince && (
            <div className="province-switcher" role="group" aria-label="切换考情省份">
              {provinces.map((prov) => {
                const isActive = prov.id === activeProvince?.id;
                return (
                  <button
                    key={prov.id}
                    type="button"
                    className={`province-switcher-btn ${isActive ? 'is-active' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => onSelectProvince(prov.id)}
                  >
                    {prov.shortName}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="kaoqing-subtab-row">
          <SegmentedTabs
            ariaLabel={`切换${provinceName}考情视图`}
            value={subTab}
            onChange={setSubTab}
            options={[
              { value: 'positions', label: '岗位与进面线' },
              { value: 'trends', label: '命题与考频' },
            ]}
          />
          {activeProvince?.examSystem && (
            <span className="meta-text">{activeProvince.examSystem}</span>
          )}
        </div>
      </div>

      {subTab === 'trends' ? (
        <ExamTrendsPanel
          data={examTrendsData}
          loading={examTrendsLoading}
          error={examTrendsError}
          provinceName={provinceName}
          hasTrends={hasTrends}
          hasBanks={hasBanks}
          onRetry={onRetryExamTrends}
          onStartTopicPractice={onStartTopicPractice}
          startingTopic={startingTopic}
          onGoShenlunPractice={onGoShenlunPractice}
          onOpenImport={onOpenImport}
        />
      ) : !hasKaoqing ? (
        <EmptyState
          icon={<IconCompass size={20} />}
          title={`${provinceName}暂未内置考情与进面线数据`}
          description="当前省份暂未录入公开进面分与岗位表，你可以先导入本省试卷练习，或切换其他已收录省份查看考情。"
          action={
            onOpenImport ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={onOpenImport}>
                <IconPlus size={14} />
                导入{provinceName}试卷
              </button>
            ) : null
          }
        />
      ) : loading ? (
        <SkeletonList count={4} />
      ) : error || !kaoqingData || !result ? (
        <ErrorState
          title={`${provinceName}考情数据加载失败`}
          description={error || `未能读取${provinceName}考情数据包`}
          onRetry={onRetry}
        />
      ) : (
        <>
          {/* 1. 视觉主角：我的成绩定位条（无卡片套卡片） */}
          <section className="card stack-md" style={{ borderColor: 'var(--color-primary-border)' }}>
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <div className="row-wrap" style={{ gap: 10 }}>
                <h2 className="section-heading">成绩定位</h2>
                {passLine200 !== null && isPassLine !== null && (
                  <span className={`badge ${isPassLine ? 'badge-success' : 'badge-danger'}`}>
                    {isPassLine ? `已过${passLineLabel} (${passLine200})` : `低于${passLineLabel} (${passLine200})`}
                  </span>
                )}
                {typeof scoreOverride?.xingceScore === 'number' && (
                  <span className="badge badge-accent tabular">
                    行测 {scoreOverride.xingceScore.toFixed(1)} + 申论参考 {shenlunInput.toFixed(1)}
                  </span>
                )}
              </div>

              <SegmentedTabs
                ariaLabel="切换分数制口径"
                value={scale}
                onChange={handleScaleChange}
                options={[
                  { value: '200', label: `${totalScale} 分制` },
                  { value: '100', label: `${convertedScale} 分制折算` },
                ]}
              />
            </div>

            <div className="grid-hero">
              <div className="stack-sm">
                <div className="row-between" style={{ alignItems: 'baseline' }}>
                  <div className="score-hero-display">
                    <input
                      id="kaoqing-score-input"
                      type="number"
                      step="0.5"
                      min={0}
                      max={scale === '100' ? convertedScale : totalScale}
                      aria-label="笔试定位分数"
                      className={`score-hero-input tabular ${inputError ? 'is-error' : ''}`}
                      value={inputText}
                      onChange={(e) => handleDirectInput(e.target.value)}
                    />
                    <span className="meta-text tabular" style={{ fontSize: 13 }}>
                      / {scale === '100' ? convertedScale : totalScale} 分
                    </span>
                  </div>
                  <span className="meta-text tabular">
                    {scale === '100'
                      ? `${totalScale}分制 ${result.score.score200.toFixed(1)}`
                      : `${convertedScale}分折算 ${result.score.score100.toFixed(1)}`}
                  </span>
                </div>

                <div className="slider-track-wrap">
                  {passMarkerPct !== null && (
                    <span
                      className="slider-pass-marker"
                      style={{ left: `${passMarkerPct}%` }}
                      title={`${passLineLabel}：${passLine200}分`}
                    />
                  )}
                  <input
                    type="range"
                    className="range-slider"
                    aria-label="调整笔试定位分数"
                    min={sliderMin}
                    max={sliderMax}
                    step={0.5}
                    value={Math.max(sliderMin, Math.min(sliderMax, displayScore))}
                    onChange={(e) => handleSliderChange(e.target.value)}
                  />
                </div>

                {inputError ? (
                  <span className="field-error">{inputError}</span>
                ) : (
                  <div className="row-between meta-text tabular">
                    <span>{sliderMin}</span>
                    {passLine200 !== null && (
                      <span>
                        合格线 {scale === '100' ? (passLine200 / divisor).toFixed(1) : passLine200}
                        {scoreRule.passLineXingce ? `（行测≥${scoreRule.passLineXingce}）` : ''}
                      </span>
                    )}
                    <span>{sliderMax}</span>
                  </div>
                )}
              </div>

              {/* 开放式三指标条（去内嵌 kpi-card 套框） */}
              <div className="metric-strip">
                <div className="metric-cell">
                  <span className="metric-label">超越样本岗位</span>
                  <strong className="metric-value-hero tabular">{result.provincePercentile}%</strong>
                  <span className="metric-sub">{provinceName}进面线</span>
                </div>
                <div className="metric-cell">
                  <span className="metric-label">稳妥 / 冲刺</span>
                  <strong className="metric-value tabular" style={{ color: 'var(--color-success)' }}>
                    {result.summary.safeCount + result.summary.sprintCount}
                  </strong>
                  <span className="metric-sub tabular">
                    稳 {result.summary.safeCount} · 冲 {result.summary.sprintCount}
                  </span>
                </div>
                <div className="metric-cell">
                  <span className="metric-label">仍需提分</span>
                  <strong className="metric-value tabular" style={{ color: 'var(--color-warning)' }}>
                    {result.summary.gapCount}
                  </strong>
                  <span className="metric-sub">低 &gt;3 分</span>
                </div>
              </div>
            </div>

            {scoreRule.note && (
              <p className="meta-text" style={{ lineHeight: 1.6 }}>
                {scoreRule.note}
              </p>
            )}
          </section>

          {/* 2. 全省各考区进面分区间图（用图例替代说明句） */}
          <section className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <h2 className="section-heading">
                {provinceName} {cityCount} 考区进面分区间（{totalScale}分制）
              </h2>
              <div className="row-wrap" style={{ gap: 12 }}>
                <div className="chart-legend" aria-hidden="true">
                  <span className="chart-legend-item">
                    <span className="legend-swatch-band" />
                    核心带 P25–P75
                  </span>
                  <span className="chart-legend-item">
                    <span className="legend-swatch-mid" />
                    中位数
                  </span>
                  <span className="chart-legend-item">
                    <span className="legend-swatch-you" />
                    当前分数
                  </span>
                </div>
                {city !== '全部' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setCity('全部')}
                  >
                    取消锁定（{city}）
                  </button>
                )}
              </div>
            </div>

            <CityScoreRangeChart
              cityStats={result.cityRankings}
              userScore200={result.score.score200}
              selectedCity={city}
              provinceName={provinceName}
              passLine200={passLine200}
              onSelectCity={(c) => {
                setCity(c);
                setVisibleLimit(24);
              }}
            />

            {kaoqingData.meta?.honestyNote && (
              <p className="trends-honesty-note">{kaoqingData.meta.honestyNote}</p>
            )}
          </section>

          {/* 3. 岗位选岗器（细线清单，收敛徽章，仅标注档位与实测/估算差异） */}
          <section className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap' }}>
              <h2 className="section-heading">岗位进面参照</h2>
              <span className="meta-text tabular">匹配 {result.summary.totalMatched} 岗</span>
            </div>

            {/* 筛选控件 */}
            <div className="stack-sm">
              <div className="grid-4">
                <div className="field">
                  <label className="field-label" htmlFor="filter-city">
                    地市 / 考区
                  </label>
                  <select
                    id="filter-city"
                    className="select"
                    value={city}
                    onChange={(e) => {
                      setCity(e.target.value);
                      setVisibleLimit(24);
                    }}
                  >
                    {cities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="filter-cat">
                    岗位类别
                  </label>
                  <select
                    id="filter-cat"
                    className="select"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      setVisibleLimit(24);
                    }}
                  >
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="filter-edu">
                    学历
                  </label>
                  <select
                    id="filter-edu"
                    className="select"
                    value={education}
                    onChange={(e) => {
                      setEducation(e.target.value);
                      setVisibleLimit(24);
                    }}
                  >
                    <option value="全部">全部学历</option>
                    <option value="本科">本科及以上</option>
                    <option value="大专">大专及以上</option>
                    <option value="研究生">研究生及以上</option>
                  </select>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="filter-kw">
                    专业 / 单位
                  </label>
                  <div className="input-with-action">
                    <input
                      id="filter-kw"
                      className="input"
                      placeholder="计算机、法学、不限…"
                      value={keyword}
                      onChange={(e) => {
                        setKeyword(e.target.value);
                        setVisibleLimit(24);
                      }}
                    />
                    <span className="input-action-btn" style={{ pointerEvents: 'none' }}>
                      <IconSearch size={14} />
                    </span>
                  </div>
                </div>
              </div>

              <div className="row-between" style={{ flexWrap: 'wrap', paddingTop: 4 }}>
                <div className="row-wrap">
                  {[
                    { v: 'all', l: '全部档位' },
                    { v: 'safe_or_sprint', l: '稳妥 / 冲刺' },
                    { v: 'safe', l: '稳妥 (≥+3)' },
                    { v: 'sprint', l: '冲刺 (±3)' },
                    { v: 'gap', l: '需提分' },
                  ].map((item) => (
                    <button
                      key={item.v}
                      type="button"
                      className={`chip ${tierFilter === item.v ? 'is-active' : ''}`}
                      onClick={() => {
                        setTierFilter(item.v);
                        setVisibleLimit(24);
                      }}
                    >
                      {item.l}
                    </button>
                  ))}
                </div>

                <div className="row-wrap" style={{ fontSize: 12.5, color: 'var(--text-secondary)', gap: 14 }}>
                  <label className="toggle-label" style={{ fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={onlyOfficial}
                      onChange={(e) => {
                        setOnlyOfficial(e.target.checked);
                        setVisibleLimit(24);
                      }}
                    />
                    <span>仅看官方实测分</span>
                  </label>
                  <label className="toggle-label" style={{ fontSize: 12.5 }}>
                    <input
                      type="checkbox"
                      checked={freshGradOnly}
                      onChange={(e) => {
                        setFreshGradOnly(e.target.checked);
                        setVisibleLimit(24);
                      }}
                    />
                    <span>仅看限应届</span>
                  </label>
                </div>
              </div>
            </div>

            {/* 细线清单（无卡片套卡片） */}
            {shownPositions.length === 0 ? (
              <EmptyState
                icon={<IconCompass size={20} />}
                title="暂无匹配岗位"
                description="放宽地市、专业关键词或档位筛选后再试。"
                action={
                  <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                    清空筛选
                  </button>
                }
              />
            ) : (
              <div>
                <div className="ledger-list">
                  {shownPositions.map((pos) => {
                    const isExpanded = selectedPosId === pos.id;
                    const tierBadge =
                      pos.tier === 'safe'
                        ? 'badge-success'
                        : pos.tier === 'sprint'
                          ? 'badge-warn'
                          : 'badge-danger';
                    const advice = pos.improvementAdvice;
                    const locLabel =
                      pos.county && pos.county !== pos.city
                        ? `${pos.city} · ${pos.county}`
                        : pos.city;

                    return (
                      <div key={pos.id} className={`ledger-row ${isExpanded ? 'is-expanded' : ''}`}>
                        <button
                          type="button"
                          className="card-interactive"
                          style={{ padding: '14px 4px' }}
                          aria-expanded={isExpanded}
                          onClick={() => setSelectedPosId(isExpanded ? null : pos.id)}
                        >
                          <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                            <div style={{ flex: 1, minWidth: 220 }}>
                              <div className="row-wrap" style={{ marginBottom: 5, gap: 8 }}>
                                <span className={`badge ${tierBadge}`}>{pos.tierLabel}</span>
                                <span
                                  className={`badge ${
                                    pos.entryScoreEstimated ? 'badge-neutral' : 'badge-accent'
                                  }`}
                                >
                                  {pos.entryScoreEstimated ? '估算参考' : '官方实测'}
                                </span>
                                <span className="meta-text">
                                  {locLabel}
                                  {pos.category ? ` · ${pos.category}` : ''}
                                  {pos.freshGradOnly ? ' · 限应届' : ''}
                                </span>
                              </div>
                              <div style={{ fontSize: 15, fontWeight: 620, color: 'var(--text-primary)' }}>
                                {pos.department} · {pos.jobTitle}
                              </div>
                              <div className="meta-text" style={{ marginTop: 4, lineHeight: 1.5, color: 'var(--text-secondary)' }}>
                                专业：{pos.major} · {pos.education} · 招 {pos.recruitCount} 人
                              </div>
                            </div>

                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <div
                                className="tabular"
                                style={{ fontSize: 18, fontWeight: 650, color: 'var(--text-primary)' }}
                              >
                                {Number(pos.entryScore).toFixed(1)}
                                <span className="meta-text"> 分</span>
                              </div>
                              <div
                                className="tabular"
                                style={{
                                  fontSize: 12,
                                  color: pos.diff >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                                  fontWeight: 600,
                                }}
                              >
                                {pos.diff >= 0 ? `+${pos.diff.toFixed(1)}` : `差 ${Math.abs(pos.diff).toFixed(1)}`}
                              </div>
                              {pos.competitionRatio ? (
                                <div className="meta-text tabular" style={{ marginTop: 2 }}>
                                  报录 {pos.competitionRatio}:1
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </button>

                        {isExpanded && advice && (
                          <div className="ledger-expand-body stack-sm">
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 7,
                                color: advice.reached ? 'var(--color-success)' : 'var(--color-primary)',
                                fontSize: 13.5,
                                fontWeight: 600,
                              }}
                            >
                              {advice.reached ? <IconCheck size={15} /> : <IconSpark size={15} />}
                              <span>{advice.headline}</span>
                            </div>

                            {!advice.reached && (advice.options || []).length > 0 && (
                              <div className="row-wrap" style={{ gap: 10, fontSize: 12.5, color: 'var(--text-primary)' }}>
                                {advice.options.map((opt) => (
                                  <span key={opt.moduleId} className="tabular">
                                    <strong>{opt.moduleName}</strong> +{opt.extraCorrectNeeded}题
                                    <span className="meta-text">
                                      （{opt.gainPerQ}分/题 · {opt.difficulty}）
                                    </span>
                                  </span>
                                ))}
                              </div>
                            )}

                            {pos.source && (
                              <div className="meta-text" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <IconAlert size={12} />
                                <span>来源：{pos.source}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {result.positions.length > visibleLimit && (
                  <div style={{ textAlign: 'center', paddingTop: 14 }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setVisibleLimit((n) => n + 30)}
                    >
                      展开更多岗位（剩余 {result.positions.length - visibleLimit} 个）
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
