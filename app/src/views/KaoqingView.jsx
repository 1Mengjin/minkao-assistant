import React, { useEffect, useMemo, useState } from 'react';
import { analyzeFujianPositioning } from '../core/analytics.js';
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
  IconSearch,
  IconSpark,
} from '../components/Icons.jsx';

export function KaoqingView({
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
}) {
  const [subTab, setSubTab] = useState('positions'); // 'positions' | 'trends'
  const [scale, setScale] = useState('200'); // '200' | '100'
  const [xingceInput, setXingceInput] = useState(() =>
    typeof scoreOverride?.xingceScore === 'number'
      ? scoreOverride.xingceScore
      : typeof latestXingceScore === 'number'
        ? latestXingceScore
        : 68.5
  );
  const [shenlunInput, setShenlunInput] = useState(() =>
    typeof latestShenlunScore === 'number' ? latestShenlunScore : 66.5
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

  // 当从诊断报告跳转带入最新行测分时自动同步
  useEffect(() => {
    if (typeof scoreOverride?.xingceScore === 'number') {
      const nextXc = Math.round(scoreOverride.xingceScore * 10) / 10;
      setXingceInput(nextXc);
      const nextTotal = Math.round((nextXc + shenlunInput) * 10) / 10;
      setManualTotal200(nextTotal);
      setInputText(scale === '100' ? String(Math.round((nextTotal / 2) * 10) / 10) : String(nextTotal));
      setInputError('');
    }
  }, [scoreOverride]);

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

  const handleScaleChange = (nextScale) => {
    setScale(nextScale);
    const displayVal =
      nextScale === '100'
        ? Math.round((manualTotal200 / 2) * 10) / 10
        : Math.round(manualTotal200 * 10) / 10;
    setInputText(String(displayVal));
    setInputError('');
  };

  const handleSliderChange = (rawVal) => {
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return;
    const score200 = scale === '100' ? Math.round(num * 20) / 10 : Math.round(num * 10) / 10;
    setManualTotal200(score200);
    setInputText(String(num));
    setInputError('');
  };

  const handleDirectInput = (str) => {
    setInputText(str);
    if (!str.trim()) {
      setInputError('请输入有效分数');
      return;
    }
    const num = Number(str);
    const maxAllowed = scale === '100' ? 100 : 200;
    if (!Number.isFinite(num) || num < 0 || num > maxAllowed) {
      setInputError(`分数需在 0–${maxAllowed} 之间`);
      return;
    }
    setInputError('');
    const score200 = scale === '100' ? Math.round(num * 20) / 10 : Math.round(num * 10) / 10;
    setManualTotal200(score200);
  };

  const result = useMemo(() => {
    if (!kaoqingData) return null;
    return analyzeFujianPositioning(kaoqingData, {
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

  const cities = useMemo(
    () => ['全部', ...(kaoqingData?.cityStats || []).map((c) => c.city)],
    [kaoqingData]
  );

  const categories = useMemo(() => {
    const set = new Set((kaoqingData?.positions || []).map((p) => p.category).filter(Boolean));
    return ['全部', ...Array.from(set)];
  }, [kaoqingData]);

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

  const displayScore = result ? (scale === '100' ? result.score.score100 : result.score.score200) : 0;
  const passLine200 = kaoqingData?.scoreRule?.passLine200 || 105;
  const isPassLine = result ? result.score.score200 >= passLine200 : false;
  const shownPositions = result ? result.positions.slice(0, visibleLimit) : [];

  return (
    <div className="stack-lg">
      <div className="stack-sm">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">福建考情与真实选岗</h1>
            <p className="page-subtitle">
              {subTab === 'trends'
                ? '基于福建省考历年真题标注统计，直击高频考点并一键发起乱序专项冲刺'
                : '用你的笔试成绩直觉对照全省 11 考区进面线，选中目标岗位一键换算「还差几道行测题」'}
            </p>
          </div>
          {subTab === 'positions' && kaoqingData && result && (
            <span className="badge badge-neutral tabular">
              收录 {kaoqingData.meta?.includedPositions || result.totalEvaluatedPositions} 岗 · 官方实测{' '}
              {kaoqingData.meta?.officialScoredCount || 0} 岗
            </span>
          )}
        </div>

        <div className="kaoqing-subtab-row">
          <SegmentedTabs
            ariaLabel="切换福建考情视图"
            value={subTab}
            onChange={setSubTab}
            options={[
              { value: 'positions', label: '岗位与进面线' },
              { value: 'trends', label: '命题与考频' },
            ]}
          />
        </div>
      </div>

      {subTab === 'trends' ? (
        <ExamTrendsPanel
          data={examTrendsData}
          loading={examTrendsLoading}
          error={examTrendsError}
          onRetry={onRetryExamTrends}
          onStartTopicPractice={onStartTopicPractice}
          startingTopic={startingTopic}
          onGoShenlunPractice={onGoShenlunPractice}
        />
      ) : loading ? (
        <SkeletonList count={4} />
      ) : error || !kaoqingData || !result ? (
        <ErrorState
          title="福建考情数据包加载失败"
          description={error || '未能读取 data/fujian/kaoqing.json'}
          onRetry={onRetry}
        />
      ) : (
        <>

      {/* 1. 顶部「我的成绩定位条」 */}
      <section
        className="card stack-md"
        style={{ borderColor: 'var(--color-primary-border)' }}
      >
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div className="row-wrap">
            <strong style={{ fontSize: 15.5 }}>我的成绩定位条</strong>
            <span className={`badge ${isPassLine ? 'badge-success' : 'badge-danger'}`}>
              {isPassLine ? `已过 A 类合格线 (${passLine200})` : `低于 A 类合格线 (${passLine200})`}
            </span>
            {typeof scoreOverride?.xingceScore === 'number' && (
              <span className="badge badge-accent tabular">
                已带入行测 {scoreOverride.xingceScore.toFixed(1)} + 申论参考 {shenlunInput.toFixed(1)}
              </span>
            )}
          </div>
          <SegmentedTabs
            ariaLabel="切换分数制口径"
            value={scale}
            onChange={handleScaleChange}
            options={[
              { value: '200', label: '200 分制（行+申）' },
              { value: '100', label: '100 分制（折算）' },
            ]}
          />
        </div>

        <div className="grid-2" style={{ alignItems: 'center' }}>
          <div className="stack-sm">
            <div className="row-between">
              <label htmlFor="kaoqing-score-input" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                拖动滑块或直接输入成绩（双口径同步联动）
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  id="kaoqing-score-input"
                  type="number"
                  step="0.5"
                  min={0}
                  max={scale === '100' ? 100 : 200}
                  className={`input tabular ${inputError ? 'is-error' : ''}`}
                  style={{ width: 92, padding: '6px 10px', textAlign: 'right', fontWeight: 650 }}
                  value={inputText}
                  onChange={(e) => handleDirectInput(e.target.value)}
                />
                <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                  / {scale} 分
                </span>
              </div>
            </div>
            <input
              type="range"
              className="range-slider"
              aria-label="调整笔试定位分数"
              min={scale === '100' ? 45 : 90}
              max={scale === '100' ? 85 : 170}
              step={0.5}
              value={Math.max(
                scale === '100' ? 45 : 90,
                Math.min(scale === '100' ? 85 : 170, displayScore)
              )}
              onChange={(e) => handleSliderChange(e.target.value)}
            />
            {inputError ? (
              <span className="field-error">{inputError}</span>
            ) : (
              <div className="row-between tabular" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                <span>200分制：{result.score.score200.toFixed(1)} 分</span>
                <span>100分制折算：{result.score.score100.toFixed(1)} 分</span>
              </div>
            )}
          </div>

          <div className="grid-3">
            <div className="kpi-card" style={{ padding: 12 }}>
              <span className="kpi-label">全省进面超越</span>
              <strong className="kpi-value tabular" style={{ fontSize: 22, color: 'var(--color-primary)' }}>
                {result.provincePercentile}%
              </strong>
              <span className="kpi-sub">样本内岗位进面线</span>
            </div>
            <div className="kpi-card" style={{ padding: 12 }}>
              <span className="kpi-label">当前稳妥 / 冲刺</span>
              <strong className="kpi-value tabular" style={{ fontSize: 22, color: 'var(--color-success)' }}>
                {result.summary.safeCount + result.summary.sprintCount}
              </strong>
              <span className="kpi-sub tabular">
                稳 {result.summary.safeCount} · 冲 {result.summary.sprintCount}
              </span>
            </div>
            <div className="kpi-card" style={{ padding: 12 }}>
              <span className="kpi-label">仍需提分岗位</span>
              <strong className="kpi-value tabular" style={{ fontSize: 22, color: 'var(--color-warning)' }}>
                {result.summary.gapCount}
              </strong>
              <span className="kpi-sub">低出进面线 &gt;3 分</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. 全省 / 各地市进面分可视化区间图（纯 SVG） */}
      <section className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>全省 11 考区进面分区间（200分制）</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              浅色块为 P25–P75 核心进面带，竖杠为中位数；点击任意地市可联动筛选下方岗位
            </p>
          </div>
          {city !== '全部' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCity('全部')}>
              取消地市锁定（当前：{city}）
            </button>
          )}
        </div>

        <CityScoreRangeChart
          cityStats={result.cityRankings}
          userScore200={result.score.score200}
          selectedCity={city}
          onSelectCity={(c) => {
            setCity(c);
            setVisibleLimit(24);
          }}
        />

        {kaoqingData.meta?.honestyNote && (
          <div
            style={{
              fontSize: 12,
              color: 'var(--text-secondary)',
              background: 'var(--bg-subtle)',
              padding: '9px 12px',
              borderRadius: 'var(--radius-sm)',
              lineHeight: 1.6,
            }}
          >
            <strong style={{ color: 'var(--text-primary)' }}>数据口径诚实说明：</strong>
            {kaoqingData.meta.honestyNote}
          </div>
        )}
      </section>

      {/* 3. 真实岗位选岗器 + 提分换算建议 */}
      <section className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 620 }}>真实岗位选岗器</h2>
            <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 2 }}>
              点击任意岗位卡片展开「提分换算建议」，直观看到距该岗进面线还差几道行测题
            </p>
          </div>
          <span className="badge badge-neutral tabular">
            匹配 {result.summary.totalMatched} 个岗位
          </span>
        </div>

        {/* 多维筛选条 */}
        <div className="stack-sm">
          <div className="grid-4">
            <div className="field">
              <label className="field-label" htmlFor="filter-city">地市 / 考区</label>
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
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-cat">岗位类别</label>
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
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-edu">学历要求</label>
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
              <label className="field-label" htmlFor="filter-kw">专业 / 单位关键词</label>
              <div className="input-with-action">
                <input
                  id="filter-kw"
                  className="input"
                  placeholder="如：计算机、不限、法学…"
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
                { v: 'safe_or_sprint', l: '仅看稳妥/冲刺' },
                { v: 'safe', l: '稳妥 (≥+3分)' },
                { v: 'sprint', l: '冲刺 (±3分)' },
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

            <div className="row-wrap" style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={onlyOfficial}
                  onChange={(e) => {
                    setOnlyOfficial(e.target.checked);
                    setVisibleLimit(24);
                  }}
                />
                仅看官方实测分
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={freshGradOnly}
                  onChange={(e) => {
                    setFreshGradOnly(e.target.checked);
                    setVisibleLimit(24);
                  }}
                />
                仅看限应届
              </label>
            </div>
          </div>
        </div>

        {/* 岗位卡片列表 */}
        {shownPositions.length === 0 ? (
          <EmptyState
            icon={<IconCompass size={20} />}
            title="当前筛选条件下暂无匹配岗位"
            description="可以放宽地市、专业关键词或取消“仅看稳妥/冲刺”筛选后再试。"
            action={
              <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
                清空所有筛选
              </button>
            }
          />
        ) : (
          <div className="stack-sm">
            {shownPositions.map((pos) => {
              const isExpanded = selectedPosId === pos.id;
              const tierBadge =
                pos.tier === 'safe'
                  ? 'badge-success'
                  : pos.tier === 'sprint'
                    ? 'badge-warn'
                    : 'badge-danger';
              const advice = pos.improvementAdvice;

              return (
                <div
                  key={pos.id}
                  style={{
                    border: `1px solid ${
                      isExpanded ? 'var(--color-primary-border)' : 'var(--border-subtle)'
                    }`,
                    borderRadius: 'var(--radius-md)',
                    background: isExpanded ? 'var(--bg-surface)' : 'var(--bg-canvas)',
                    transition: 'border-color var(--dur-fast) var(--ease-out-expo)',
                  }}
                >
                  <button
                    type="button"
                    className="card-interactive"
                    style={{ padding: '14px 16px' }}
                    aria-expanded={isExpanded}
                    onClick={() => setSelectedPosId(isExpanded ? null : pos.id)}
                  >
                    <div className="row-between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div className="row-wrap" style={{ marginBottom: 6 }}>
                          <span className={`badge ${tierBadge}`}>{pos.tierLabel}</span>
                          <span className="badge badge-neutral">
                            {pos.city}
                            {pos.county && pos.county !== pos.city ? ` · ${pos.county}` : ''}
                          </span>
                          <span className="badge badge-neutral">{pos.category}</span>
                          <span
                            className={`badge ${
                              pos.entryScoreEstimated ? 'badge-neutral' : 'badge-accent'
                            }`}
                          >
                            {pos.entryScoreEstimated ? '估算参考线' : '官方实测分'}
                          </span>
                          {pos.freshGradOnly && <span className="badge badge-neutral">限应届</span>}
                        </div>
                        <div style={{ fontSize: 15, fontWeight: 620, color: 'var(--text-primary)' }}>
                          {pos.department} · {pos.jobTitle}
                        </div>
                        <div
                          style={{
                            fontSize: 12.5,
                            color: 'var(--text-secondary)',
                            marginTop: 4,
                            lineHeight: 1.5,
                          }}
                        >
                          专业：{pos.major} · {pos.education} · 招 {pos.recruitCount} 人
                        </div>
                      </div>

                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div
                          className="tabular"
                          style={{ fontSize: 18, fontWeight: 650, color: 'var(--text-primary)' }}
                        >
                          {Number(pos.entryScore).toFixed(1)}
                          <span style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--text-muted)' }}>
                            {' '}
                            分
                          </span>
                        </div>
                        <div
                          className="tabular"
                          style={{
                            fontSize: 12,
                            color:
                              pos.diff >= 0 ? 'var(--color-success)' : 'var(--color-danger)',
                            fontWeight: 550,
                          }}
                        >
                          {pos.diff >= 0 ? `高出 +${pos.diff.toFixed(1)}` : `差 ${Math.abs(pos.diff).toFixed(1)} 分`}
                        </div>
                        <div className="tabular" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                          报录比：{pos.competitionRatio ? `${pos.competitionRatio}:1` : '暂无单岗统计'}
                        </div>
                      </div>
                    </div>
                  </button>

                  {/* 展开：提分换算建议 */}
                  {isExpanded && advice && (
                    <div
                      className="stack-sm"
                      style={{
                        padding: '12px 16px 16px',
                        borderTop: '1px solid var(--border-subtle)',
                        background: 'var(--bg-surface)',
                        borderRadius: '0 0 var(--radius-md) var(--radius-md)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: advice.reached
                            ? 'var(--color-success-soft)'
                            : 'var(--color-primary-soft)',
                          border: `1px solid ${
                            advice.reached
                              ? 'var(--color-success-border)'
                              : 'var(--color-primary-border)'
                          }`,
                          color: advice.reached ? 'var(--color-success)' : 'var(--color-primary)',
                          fontSize: 13.5,
                          fontWeight: 600,
                        }}
                      >
                        {advice.reached ? <IconCheck size={16} /> : <IconSpark size={16} />}
                        <span>{advice.headline}</span>
                      </div>

                      {!advice.reached && (advice.options || []).length > 0 && (
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                            按行测各模块单题分值与提分性价比等价换算：
                          </div>
                          <div className="row-wrap">
                            {advice.options.map((opt) => (
                              <span key={opt.moduleId} className="badge badge-neutral tabular">
                                {opt.moduleName} 多对 {opt.extraCorrectNeeded} 题（{opt.gainPerQ}分/题 ·{' '}
                                {opt.difficulty}）
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <IconAlert size={13} />
                        <span>数据来源：{pos.source}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {result.positions.length > visibleLimit && (
              <div style={{ textAlign: 'center', paddingTop: 8 }}>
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
