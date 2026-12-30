import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  hydrateRichHtmlAssets,
  isPackAssetPath,
  resolvePackAssetUrl,
} from '../core/dataLoader.js';
import { isSlimClientBundle } from '../core/packManager.js';
import { IconAlert, IconClose, IconFile, IconRefresh } from './Icons.jsx';

const PackAssetContext = createContext({
  baseUrl: '',
  packRevision: 0,
  hasInstalledPack: false,
});

export function PackAssetProvider({ baseUrl = '', packRevision = 0, hasInstalledPack = false, children }) {
  return (
    <PackAssetContext.Provider value={{ baseUrl, packRevision, hasInstalledPack }}>
      {children}
    </PackAssetContext.Provider>
  );
}

export function PackImage({ src, alt = '', ...props }) {
  const { baseUrl, packRevision, hasInstalledPack } = useContext(PackAssetContext);
  const isManaged = isPackAssetPath(src);
  const needsAsyncWait = isManaged && (isSlimClientBundle() || hasInstalledPack);

  const [resolvedSrc, setResolvedSrc] = useState(() => (needsAsyncWait ? '' : src || ''));

  useEffect(() => {
    if (!src) {
      setResolvedSrc('');
      return undefined;
    }
    if (!isManaged) {
      setResolvedSrc(src);
      return undefined;
    }
    if (!isSlimClientBundle() && !hasInstalledPack) {
      setResolvedSrc(src);
      return undefined;
    }

    let cancelled = false;
    resolvePackAssetUrl(src, { baseUrl }).then((nextUrl) => {
      if (!cancelled) {
        setResolvedSrc(nextUrl || src);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, isManaged, baseUrl, packRevision, hasInstalledPack]);

  if (!resolvedSrc) return null;
  return <img src={resolvedSrc} alt={alt} {...props} />;
}

export function SegmentedTabs({ options, value, onChange, ariaLabel = '切换标签' }) {
  const containerRef = useRef(null);
  const tabRefs = useRef({});
  const [indicator, setIndicator] = useState({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const update = () => {
      const activeEl = tabRefs.current[value];
      const containerEl = containerRef.current;
      if (!activeEl || !containerEl) return;
      setIndicator({
        left: activeEl.offsetLeft,
        width: activeEl.offsetWidth,
        ready: true,
      });
    };
    update();
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      const ro = new ResizeObserver(update);
      ro.observe(containerRef.current);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [value, options]);

  return (
    <div className="segmented-tabs" role="tablist" aria-label={ariaLabel} ref={containerRef}>
      {indicator.ready && (
        <span
          className="segmented-indicator"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            ref={(el) => {
              tabRefs.current[opt.value] = el;
            }}
            className={`segmented-tab ${isActive ? 'is-active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
            {typeof opt.count === 'number' && (
              <span style={{ opacity: 0.65, marginLeft: 4, fontSize: 12 }} className="tabular">
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  large = false,
  compact = false,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal-panel ${large ? 'modal-panel-lg' : compact ? 'modal-panel-sm' : ''}`}>
        <div className="modal-header">
          <div>
            <h3 className="modal-title">{title}</h3>
            {subtitle && (
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="关闭弹窗"
            style={{ width: 32, padding: 0 }}
          >
            <IconClose size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function SkeletonList({ count = 3 }) {
  return (
    <div className="grid-2">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card card-compact stack-sm" aria-busy="true">
          <div className="row-between">
            <div className="skeleton" style={{ width: 72, height: 18 }} />
            <div className="skeleton" style={{ width: 56, height: 16 }} />
          </div>
          <div className="skeleton" style={{ width: '78%', height: 20, marginTop: 6 }} />
          <div className="skeleton" style={{ width: '56%', height: 14 }} />
          <div className="row-between" style={{ marginTop: 12 }}>
            <div className="skeleton" style={{ width: 92, height: 28 }} />
            <div className="skeleton" style={{ width: 74, height: 28 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="state-box">
      <div className="state-icon">{icon || <IconFile size={20} />}</div>
      <div className="state-title">{title}</div>
      {description && <p className="state-desc">{description}</p>}
      {action && <div style={{ marginTop: 4 }}>{action}</div>}
    </div>
  );
}

export function ErrorState({ title = '数据加载失败', description, onRetry }) {
  return (
    <div className="state-box">
      <div
        className="state-icon"
        style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
      >
        <IconAlert size={20} />
      </div>
      <div className="state-title">{title}</div>
      {description && <p className="state-desc">{description}</p>}
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <IconRefresh size={14} />
          重新加载
        </button>
      )}
    </div>
  );
}

export function ToastStack({ toasts }) {
  if (!toasts || toasts.length === 0) return null;
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.type ? `is-${t.type}` : ''}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

export function formatDuration(seconds = 0) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function formatDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const HTML_TAG_RE = /<(?:img|p|br|div|table|thead|tbody|tr|td|th|ul|ol|li|strong|em|b|i|span|h[1-6]|sup|sub|blockquote)\b/i;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function hasRichMarkup(text) {
  if (!text) return false;
  const s = String(text);
  return HTML_TAG_RE.test(s) || /!\[[^\]]*\]\([^)]+\)/.test(s);
}

export function markdownOrHtmlToHtml(raw, { inline = false } = {}) {
  const text = String(raw || '');
  if (!text.trim()) return '';

  // 已含 HTML 标签时，补充转换可能夹杂的 Markdown 图片与加粗语法
  if (HTML_TAG_RE.test(text)) {
    return text
      .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_m, alt, src) => {
        return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt || '配图')}" loading="lazy" />`;
      })
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }

  // 纯文本 / Markdown 安全转 HTML
  const renderInline = (line) => {
    let out = escapeHtml(line);
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;|\s+"[^"]*")?\)/g, (_m, alt, src) => {
      return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt || '配图')}" loading="lazy" />`;
    });
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    return out;
  };

  if (inline) {
    return renderInline(text).replace(/\r?\n/g, '<br />');
  }

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paraBuf = [];
  let listBuf = [];

  const flushPara = () => {
    if (paraBuf.length === 0) return;
    blocks.push(`<p>${paraBuf.map(renderInline).join('<br />')}</p>`);
    paraBuf = [];
  };

  const flushList = () => {
    if (listBuf.length === 0) return;
    blocks.push(`<ul>${listBuf.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
    listBuf = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      flushList();
      blocks.push(`<h4>${renderInline(headingMatch[1])}</h4>`);
      continue;
    }
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      flushPara();
      listBuf.push(bulletMatch[1]);
      continue;
    }
    flushList();
    paraBuf.push(line);
  }
  flushPara();
  flushList();

  return blocks.join('');
}

export function RichContent({ content, className = '', inline = false }) {
  const { baseUrl, packRevision, hasInstalledPack } = useContext(PackAssetContext);
  const rawHtml = !content || !String(content).trim() ? '' : markdownOrHtmlToHtml(content, { inline });
  const hasPackAssets = Boolean(rawHtml && rawHtml.includes('assets/'));
  const shouldHydrate = hasPackAssets && (isSlimClientBundle() || hasInstalledPack);

  const [hydratedHtml, setHydratedHtml] = useState(() => (shouldHydrate ? '' : rawHtml));

  useEffect(() => {
    if (!rawHtml) {
      setHydratedHtml('');
      return undefined;
    }
    if (!shouldHydrate) {
      setHydratedHtml(rawHtml);
      return undefined;
    }
    let cancelled = false;
    hydrateRichHtmlAssets(rawHtml, { baseUrl }).then((nextHtml) => {
      if (!cancelled) {
        setHydratedHtml(nextHtml || rawHtml);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawHtml, shouldHydrate, baseUrl, packRevision]);

  if (!rawHtml) return null;
  const outputHtml = shouldHydrate ? hydratedHtml : rawHtml;
  if (!outputHtml) return null;

  if (inline) {
    return <span className={className} dangerouslySetInnerHTML={{ __html: outputHtml }} />;
  }
  return <div className={className} dangerouslySetInnerHTML={{ __html: outputHtml }} />;
}
