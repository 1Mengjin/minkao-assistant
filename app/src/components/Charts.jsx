import React, { useState } from 'react';

/**
 * 纯 SVG 极简历次作答分数折线图（零第三方图表依赖）
 */
export function ScoreTrendChart({ points = [], height = 196 }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!points || points.length === 0) {
    return null;
  }

  const width = 640;
  const padL = 38;
  const padR = 20;
  const padT = 20;
  const padB = 30;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const scores = points.map((p) => Number(p.score) || 0);
  const minVal = Math.max(0, Math.floor(Math.min(...scores, 50) / 10) * 10);
  const maxVal = Math.min(100, Math.ceil(Math.max(...scores, 80) / 10) * 10);
  const range = Math.max(10, maxVal - minVal);

  const coords = points.map((p, i) => {
    const x = points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
    const y = padT + innerH - (((Number(p.score) || 0) - minVal) / range) * innerH;
    return { ...p, x, y };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const ticks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
  const activePoint = hoverIdx !== null ? coords[hoverIdx] : coords[coords.length - 1];

  return (
    <div style={{ width: '100%' }}>
      <div className="row-between" style={{ marginBottom: 10, fontSize: 12.5, color: 'var(--text-secondary)' }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activePoint ? `${activePoint.label} · ${activePoint.subjectLabel || '模考'}` : '历次作答'}
        </span>
        {activePoint && (
          <strong style={{ color: 'var(--accent)', fontSize: 15, flexShrink: 0 }} className="tabular">
            {Number(activePoint.score).toFixed(1)} 分
          </strong>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label="历次作答分数趋势折线图"
      >
        {ticks.map((tick) => {
          const y = padT + innerH - ((tick - minVal) / range) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="rgba(24,26,31,0.08)"
                strokeDasharray="3 3"
              />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#7A808E">
                {tick}
              </text>
            </g>
          );
        })}

        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#1F4E5F"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {coords.map((c, i) => {
          const isSelected = hoverIdx === i || (hoverIdx === null && i === coords.length - 1);
          return (
            <g
              key={c.id || i}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              onClick={() => setHoverIdx(i)}
            >
              <circle cx={c.x} cy={c.y} r="12" fill="transparent" />
              <circle
                cx={c.x}
                cy={c.y}
                r={isSelected ? 5 : 3.5}
                fill={isSelected ? '#1F4E5F' : '#FFFFFF'}
                stroke="#1F4E5F"
                strokeWidth="2"
              />
              {(coords.length <= 8 || i === 0 || i === coords.length - 1 || isSelected) && (
                <text
                  x={c.x}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize="11"
                  fill={isSelected ? '#181A1F' : '#7A808E'}
                >
                  {c.shortDate || c.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * 各考区进面分可视化区间条形图（纯 SVG，动态适配多省分值区间，标出“你在这里”竖线）
 */
export function CityScoreRangeChart({
  cityStats = [],
  userScore200 = 135,
  selectedCity = '全部',
  provinceName = '',
  passLine200 = null,
  onSelectCity,
}) {
  if (!cityStats || cityStats.length === 0) return null;

  const rowH = 36;
  const padT = 34;
  const padB = 26;
  const padL = 76;
  const padR = 58;
  const width = 680;
  const height = padT + cityStats.length * rowH + padB;
  const innerW = width - padL - padR;

  // 根据真实地市区间与当前分数动态确定横轴刻度，兼容多省分值差异
  const allVals = [];
  for (const item of cityStats) {
    if (Number.isFinite(item.minEntryScore)) allVals.push(item.minEntryScore);
    if (Number.isFinite(item.maxEntryScore)) allVals.push(item.maxEntryScore);
    if (Number.isFinite(item.p25)) allVals.push(item.p25);
    if (Number.isFinite(item.p75)) allVals.push(item.p75);
    if (Number.isFinite(item.medianEntryScore)) allVals.push(item.medianEntryScore);
    if (Number.isFinite(item.avgEntryScore)) allVals.push(item.avgEntryScore);
  }
  const rawMin = allVals.length > 0 ? Math.min(...allVals) : 105;
  const rawMax = allVals.length > 0 ? Math.max(...allVals) : 160;
  const minScale = Math.max(60, Math.floor((Math.min(rawMin, passLine200 || rawMin) - 5) / 10) * 10);
  const maxScale = Math.min(200, Math.ceil((Math.max(rawMax, userScore200) + 5) / 10) * 10);
  const span = Math.max(30, maxScale - minScale);

  const toX = (score) => {
    const clamped = Math.max(minScale, Math.min(maxScale, Number(score) || minScale));
    return padL + ((clamped - minScale) / span) * innerW;
  };

  const step = span <= 50 ? 10 : span <= 90 ? 10 : 15;
  const axisTicks = [];
  for (let t = Math.ceil(minScale / step) * step; t <= maxScale; t += step) {
    axisTicks.push(t);
  }

  const userX = toX(userScore200);
  const labelPrefix = provinceName ? `${provinceName}各地市` : '各考区';

  return (
    <div style={{ width: '100%' }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label={`${labelPrefix}进面分数区间与成绩定位图`}
      >
        {/* 刻度网格 */}
        {axisTicks.map((t) => {
          const x = toX(t);
          return (
            <g key={t}>
              <line
                x1={x}
                y1={padT - 6}
                x2={x}
                y2={height - padB}
                stroke="rgba(24,26,31,0.07)"
                strokeWidth="1"
              />
              <text x={x} y={height - 8} textAnchor="middle" fontSize="11" fill="#7A808E">
                {t}
              </text>
            </g>
          );
        })}

        {/* 各地市区间条 */}
        {cityStats.map((item, idx) => {
          const y = padT + idx * rowH + rowH / 2;
          const mid = item.medianEntryScore ?? item.avgEntryScore ?? 130;
          const p25 = item.p25 ?? mid - 5;
          const p75 = item.p75 ?? mid + 5;
          const minVal = item.minEntryScore ?? Math.max(minScale, p25 - 8);
          const maxVal = item.maxEntryScore ?? Math.min(maxScale, p75 + 8);
          const isSelected = selectedCity === item.city;
          const isAboveMid = userScore200 >= mid;

          return (
            <g
              key={item.city}
              style={{ cursor: onSelectCity ? 'pointer' : 'default' }}
              onClick={() => onSelectCity && onSelectCity(isSelected ? '全部' : item.city)}
            >
              {isSelected && (
                <rect
                  x={2}
                  y={y - 15}
                  width={width - 4}
                  height={30}
                  rx="4"
                  fill="rgba(31,78,95,0.07)"
                />
              )}
              <text
                x={padL - 10}
                y={y + 4}
                textAnchor="end"
                fontSize="12.5"
                fontWeight={isSelected ? '650' : '500'}
                fill={isSelected ? '#1F4E5F' : '#181A1F'}
              >
                {item.city}
              </text>

              {/* 全区间细线 min - max */}
              <line
                x1={toX(minVal)}
                y1={y}
                x2={toX(maxVal)}
                y2={y}
                stroke="rgba(24,26,31,0.16)"
                strokeWidth="1.8"
                strokeLinecap="round"
              />

              {/* 核心进面区间 p25 - p75 */}
              <rect
                x={toX(p25)}
                y={y - 6}
                width={Math.max(8, toX(p75) - toX(p25))}
                height={12}
                rx="2"
                fill={isAboveMid ? 'rgba(42,107,82,0.20)' : 'rgba(31,78,95,0.15)'}
                stroke={isAboveMid ? '#2A6B52' : '#1F4E5F'}
                strokeWidth="1.1"
              />

              {/* 中位数标记线 */}
              <line
                x1={toX(mid)}
                y1={y - 8}
                x2={toX(mid)}
                y2={y + 8}
                stroke={isAboveMid ? '#2A6B52' : '#1F4E5F'}
                strokeWidth="2.2"
                strokeLinecap="round"
              />

              {/* 右侧中位数 */}
              <text
                x={width - padR + 8}
                y={y + 4}
                textAnchor="start"
                fontSize="11.5"
                fill="#525866"
                className="tabular"
              >
                {Number(mid).toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* “你在这里” 竖线 */}
        <line
          x1={userX}
          y1={padT - 8}
          x2={userX}
          y2={height - padB}
          stroke="#B43838"
          strokeWidth="1.6"
          strokeDasharray="4 3"
        />
        <g transform={`translate(${Math.min(width - 96, Math.max(padL, userX))}, 13)`}>
          <rect x="-42" y="-10" width="84" height="19" rx="3" fill="#B43838" />
          <text x="0" y="3" textAnchor="middle" fontSize="11" fontWeight="600" fill="#FAF9F6">
            当前 {Number(userScore200).toFixed(1)}
          </text>
        </g>
      </svg>
    </div>
  );
}

/**
 * 行测六模块能力条形分布
 */
export function ModuleAbilityBars({ modules = [] }) {
  if (!modules || modules.length === 0) return null;

  return (
    <div className="stack-md">
      {modules.map((m) => {
        const pct = Math.max(0, Math.min(100, Math.round(m.accuracy || 0)));
        const barColor =
          pct >= 75
            ? 'var(--status-success)'
            : pct >= 55
              ? 'var(--accent)'
              : 'var(--status-warn)';

        return (
          <div key={m.id || m.name} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div className="row-between" style={{ fontSize: 13 }}>
              <span style={{ fontWeight: 550, color: 'var(--text-primary)' }}>{m.name}</span>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12 }} className="tabular">
                {m.correct}/{m.total} 题 · <strong style={{ color: barColor }}>{pct}%</strong>
                {typeof m.avgSeconds === 'number' && m.avgSeconds > 0 ? ` · ${m.avgSeconds}s/题` : ''}
              </span>
            </div>
            <div className="progress-track" style={{ height: 6 }}>
              <div
                className="progress-fill"
                style={{ width: `${pct}%`, background: barColor }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
