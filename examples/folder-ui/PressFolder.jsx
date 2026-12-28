/**
 * Morning Press · 晨报档案文件夹 React 参考组件
 *
 * UI 交互灵感致谢：
 * 卡片堆叠、点击抽拉与封面轻微挤压回弹的交互形式，灵感来自 @ncdai/wallet
 * （`npx shadcn add @ncdai/wallet`），并改写为带错落索引贴与报架全页视图的纸质档案文件夹。
 *
 * 零外部业务依赖，直接传入 `papers`（即 `createEdition()` / `attachReadingTrail()` 产出的数组）即可使用。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import './press-folder.css';

const WEATHER_GLYPH = { clear: '☀', cloudy: '☁', fog: '≡', rain: '☂', snow: '❄', storm: '⚡' };
const WEATHER_EN = { clear: 'Clear', cloudy: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Storm' };
const CN_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const EN_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SHEET_REST_Y = [-20, -28, -36];
const SHEET_PEEK_BOOST = 14;
const SHEET_PULL_Y = -186;
const SHEET_TUCKED_Y = -8;

function safeHttpUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function parseDateParts(issueDate) {
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return null;
  const d = new Date(`${issueDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return {
    mmdd: issueDate.slice(5),
    cnWeek: CN_WEEKDAYS[d.getUTCDay()],
    enWeek: EN_WEEKDAYS[d.getUTCDay()],
  };
}

export function formatWeatherBrief(weather) {
  if (!weather) return null;
  const glyph = WEATHER_GLYPH[weather.condition] || '';
  const range = Number.isFinite(weather.temp_min_c) && Number.isFinite(weather.temp_max_c)
    ? `${weather.temp_min_c}–${weather.temp_max_c}°C`
    : Number.isFinite(weather.temp_c) ? `${weather.temp_c}°C` : '';
  const cond = weather.label || WEATHER_EN[weather.condition] || '';
  return [glyph, weather.city || weather.display_name || '', cond, range].filter(Boolean).join(' ');
}

function formatWeatherCompact(weather) {
  if (!weather) return '';
  if (Number.isFinite(weather.temp_min_c) && Number.isFinite(weather.temp_max_c)) {
    return `${weather.temp_min_c}–${weather.temp_max_c}°C`;
  }
  return Number.isFinite(weather.temp_c) ? `${weather.temp_c}°C` : '';
}

export function paperStatsText(paper, companionName = 'Ta') {
  if (!paper) return '';
  const reads = paper.read_count ?? (paper.reads?.filter((r) => r.kind === 'fetch').length ?? 0);
  const searches = paper.search_count ?? (paper.reads?.filter((r) => r.kind === 'search').length ?? 0);
  const agents = paper.agent_count ?? (paper.reads?.filter((r) => r.kind === 'agent').length ?? 0);
  const parts = [];
  if (reads > 0) parts.push(`${companionName} 翻了 ${reads} 篇`);
  if (searches > 0) parts.push(`搜了 ${searches} 次`);
  if (agents > 0) parts.push(`派了 ${agents} 次助手`);
  return parts.length ? parts.join(' · ') : '只扫了报面';
}

function sheetOffsetY(idx, activeIndex, peekIndex, entered) {
  if (!entered) return 0;
  if (activeIndex !== null) return idx === activeIndex ? SHEET_PULL_Y : SHEET_TUCKED_Y;
  const base = SHEET_REST_Y[idx] ?? -20;
  return base - (peekIndex === idx ? SHEET_PEEK_BOOST : 0);
}

const Chevron = () => (
  <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 2.5 8 6l-3.5 3.5" />
  </svg>
);

export function PressFolder({
  papers = [],
  companionName = 'Ta',
  emptyMessage = '文件夹还空着，明早醒来时会夹进第一份晨报。',
  onOpenIssue,
  onOpenArchive,
  onOpenSettings,
}) {
  const recent = papers.slice(0, 3);
  const count = recent.length;
  const [activeIndex, setActiveIndex] = useState(null);
  const [peekIndex, setPeekIndex] = useState(null);
  const [squeezeKey, setSqueezeKey] = useState(0);
  const [entered, setEntered] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver !== 'function') { setEntered(true); return undefined; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setEntered(true);
        io.disconnect();
      }
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (activeIndex !== null && activeIndex >= count) setActiveIndex(null);
  }, [activeIndex, count]);

  const selectSheet = useCallback((idx) => {
    setPeekIndex(null);
    setActiveIndex((cur) => {
      const next = cur === idx ? null : idx;
      if (next !== null) setSqueezeKey((k) => k + 1);
      return next;
    });
  }, []);

  useEffect(() => {
    if (activeIndex === null) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setActiveIndex(null); };
    const onDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setActiveIndex(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [activeIndex]);

  const latest = recent[0] || null;
  const headroom = count === 0 ? 104 : activeIndex !== null ? 220 : 78;

  return (
    <section className="press-folder-section" aria-label="晨报架">
      <header className="press-folder-head">
        <h2 className="press-folder-h">晨报架<span className="latin">morning press</span></h2>
        {count > 0 && onOpenArchive && (
          <button type="button" className="press-folder-head-act" onClick={() => onOpenArchive(latest)}>
            翻看全部
          </button>
        )}
      </header>

      <div ref={rootRef} className={`press-folder${activeIndex !== null ? ' has-active' : ''}${count === 0 ? ' is-empty' : ''}`}>
        <div className="pf-backboard" aria-hidden="true">
          <span className="pf-back-ear" />
        </div>

        <ul
          className="pf-stage"
          style={{ height: `${headroom}px` }}
          aria-label="最近三期晨报"
          onPointerLeave={() => setPeekIndex(null)}
        >
          {count === 0 ? (
            <li className="pf-sheet is-empty-sheet is-slot-0" style={{ transform: `translate3d(0, ${entered ? -88 : 0}px, 0)` }}>
              <span className="pf-index-tab is-tab-0 is-static">
                <i className="pf-tab-band" aria-hidden="true" />
                <span className="pf-tab-date">晨报</span>
              </span>
              <div className="pf-empty-body">
                <p>{emptyMessage}</p>
                {onOpenSettings && (
                  <button type="button" className="pf-open-btn" onClick={onOpenSettings}>
                    <span>去配置晨报</span><Chevron />
                  </button>
                )}
              </div>
            </li>
          ) : (
            recent.map((paper, idx) => {
              const isActive = idx === activeIndex;
              const parts = parseDateParts(paper.issue_date);
              const y = sheetOffsetY(idx, activeIndex, peekIndex, entered);
              const headlines = (paper.items || []).slice(0, 3);
              const readAny = ((paper.read_count ?? 0) + (paper.search_count ?? 0) + (paper.agent_count ?? 0) > 0)
                || Boolean(paper.items?.some((item) => item.opened));
              const wxGlyph = paper.weather ? WEATHER_GLYPH[paper.weather.condition] || '' : '';

              return (
                <li
                  key={paper.id || paper.issue_date}
                  className={`pf-sheet is-slot-${idx}${isActive ? ' is-active' : ''}${activeIndex !== null && !isActive ? ' is-tucked' : ''}`}
                  style={{ zIndex: isActive ? 6 : 4 - idx, transform: `translate3d(0, ${y}px, 0)` }}
                  onPointerMove={(e) => {
                    if (e.pointerType !== 'touch' && activeIndex === null) setPeekIndex(idx);
                  }}
                >
                  <button
                    type="button"
                    className={`pf-index-tab is-tab-${idx}${isActive ? ' is-on' : ''}`}
                    aria-expanded={isActive}
                    onClick={() => selectSheet(idx)}
                  >
                    <i className="pf-tab-band" aria-hidden="true" />
                    <span className="pf-tab-date">{parts ? `${parts.mmdd} ${parts.cnWeek}` : paper.issue_date}</span>
                    {wxGlyph && <span className="pf-tab-wx" aria-hidden="true">{wxGlyph}</span>}
                    {readAny && <i className="pf-tab-dot" title={`${companionName} 翻过这期`} />}
                  </button>

                  <div className="pf-sheet-paper">
                    <span className="pf-sheet-sheen" aria-hidden="true" />
                    <button type="button" className="pf-sheet-head" aria-expanded={isActive} onClick={() => selectSheet(idx)}>
                      <span className="pf-sheet-mast">
                        <span className="pf-sheet-title">Morning Press</span>
                        <span className="pf-sheet-date">{paper.issue_date}</span>
                      </span>
                      <span className="pf-sheet-wx">{formatWeatherCompact(paper.weather)}</span>
                    </button>

                    <div className="pf-sheet-body" inert={isActive ? undefined : ''}>
                      {paper.weather && <div className="pf-card-weather-line">{formatWeatherBrief(paper.weather)}</div>}
                      <ul className="pf-card-headlines">
                        {headlines.map((item, hIdx) => (
                          <li key={hIdx} className={item.opened ? 'is-opened' : ''}>
                            <span className="pf-hl-dot" aria-hidden="true" />
                            <span className="pf-hl-text">{item.title}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="pf-card-foot">
                        <span className="pf-card-stat">{paperStatsText(paper, companionName)}</span>
                        {onOpenIssue && (
                          <button
                            type="button"
                            className="pf-open-btn"
                            onClick={(e) => { e.stopPropagation(); onOpenIssue(paper); }}
                          >
                            <span>翻开全文</span><Chevron />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })
          )}
        </ul>

        <div key={squeezeKey} className={`pf-cover${squeezeKey > 0 ? ' is-squeezing' : ''}`}>
          <span className="pf-cover-spine" aria-hidden="true" />
          <span className="pf-cover-crease" aria-hidden="true" />
          <div className="pf-cover-inner">
            <div className="pf-cover-foot">
              <div className="pf-label-plate">
                <div className="pf-brand-script">Morning Press</div>
                <div className="pf-brand-meta">
                  <span>晨报文件夹</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {count > 0
                      ? `近 ${count} 期${latest?.weather?.city ? ` · ${latest.weather.city}` : ''}`
                      : '每日清晨递报'}
                  </span>
                </div>
              </div>
              <div className="pf-pocket-ops">
                {count > 0 && onOpenArchive && (
                  <button type="button" className="pf-pocket-btn is-text" onClick={() => onOpenArchive(latest)}>
                    <span>报架</span><Chevron />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function BroadsheetModal({ papers = [], activeDate, companionName = 'Ta', onSelectDate, onClose }) {
  const current = papers.find((p) => p.issue_date === activeDate) || papers[0] || null;
  if (!current) return null;

  const parts = parseDateParts(current.issue_date);
  const reads = current.reads || [];

  return (
    <div className="bs-modal-backdrop" role="dialog" aria-modal="true" aria-label="晨报详情"
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="bs-modal-panel">
        <div className="bs-modal-top">
          <nav className="papers-dates" aria-label="按日期切换晨报">
            {papers.map((p) => {
              const dp = parseDateParts(p.issue_date);
              const on = p.issue_date === current.issue_date;
              const activeRead = ((p.read_count ?? 0) + (p.search_count ?? 0) + (p.agent_count ?? 0) > 0)
                || Boolean(p.items?.some((i) => i.opened));
              return (
                <button
                  key={p.id || p.issue_date}
                  type="button"
                  className={`paper-date-pill${on ? ' is-on' : ''}`}
                  aria-current={on ? 'date' : undefined}
                  onClick={() => onSelectDate?.(p.issue_date)}
                >
                  <span>{dp ? `${dp.mmdd} ${dp.cnWeek}` : p.issue_date}</span>
                  {activeRead && <i className="paper-date-dot" aria-hidden="true" />}
                </button>
              );
            })}
          </nav>
          <button type="button" className="bs-close-btn" onClick={onClose} aria-label="合上报纸">×</button>
        </div>

        <article className="broadsheet" aria-label="当日晨报">
          <header className="bs-masthead">
            <div className="bs-mast-rule" aria-hidden="true" />
            <div className="bs-mast-row">
              <div>
                <div className="bs-mast-script">Morning Press</div>
                <div className="bs-mast-date">{current.issue_date}{parts ? ` · ${parts.enWeek}` : ''}</div>
              </div>
              <div className="bs-mast-meta">
                <span>{(current.items || []).length} 条要闻</span>
                {current.meta?.curator === 'model' && <span>偏好选稿</span>}
              </div>
            </div>
            {current.weather && (
              <div className="bs-weather-bar">
                <span className="bs-wx-glyph" aria-hidden="true">{WEATHER_GLYPH[current.weather.condition] || '☁'}</span>
                <span className="bs-wx-city">{current.weather.city || current.weather.display_name}</span>
                <span>{current.weather.label || WEATHER_EN[current.weather.condition] || ''}</span>
                {Number.isFinite(current.weather.temp_min_c) && Number.isFinite(current.weather.temp_max_c) && (
                  <span className="bs-wx-range">{current.weather.temp_min_c}°C – {current.weather.temp_max_c}°C</span>
                )}
                {Number.isFinite(current.weather.temp_c) && <span className="bs-wx-now">实况 {current.weather.temp_c}°C</span>}
                {Number.isFinite(current.weather.precip_prob_pct) && <span className="bs-wx-rain">降水 {current.weather.precip_prob_pct}%</span>}
              </div>
            )}
            <div className="bs-mast-rule is-double" aria-hidden="true" />
          </header>

          <ol className="bs-articles">
            {(current.items || []).map((item, idx) => {
              const href = safeHttpUrl(item.url);
              const reading = current.readings?.find((r) => r.number === idx + 1 && r.note);
              return (
                <li key={item.url || idx} className={`bs-article${item.opened ? ' is-opened' : ''}`}>
                  <div className="bs-art-top">
                    <span className="bs-source">{item.source}</span>
                    {item.opened && <span className="bs-opened-tag">✦ {companionName} 翻过这篇</span>}
                  </div>
                  <h3 className="bs-headline">
                    {href ? <a href={href} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}
                  </h3>
                  {item.summary && <p className="bs-summary">{item.summary}</p>}
                  {reading && <p className="bs-reading-note">细读笔记：{reading.note}</p>}
                  {href && (
                    <div className="bs-art-foot">
                      <a className="bs-ext-link" href={href} target="_blank" rel="noopener noreferrer">
                        {new URL(href).hostname.replace(/^www\./, '')} ↗
                      </a>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </article>

        <section className="bs-trail" aria-label="翻阅轨迹">
          <div className="bs-trail-summary">{paperStatsText(current, companionName)}</div>
          {reads.length === 0 ? (
            <p className="bs-trail-empty">今天 {companionName} 只扫了报面，没有再顺着链接翻出去。</p>
          ) : (
            <ul className="bs-trail-list">
              {reads.map((entry, idx) => {
                const href = entry.kind === 'fetch' ? safeHttpUrl(entry.url) : null;
                const kindLabel = entry.kind === 'fetch' ? '打开网页' : entry.kind === 'search' ? '搜索网页' : '派出助手';
                const glyph = entry.kind === 'fetch' ? '✦' : entry.kind === 'search' ? '⌕' : '◇';
                return (
                  <li key={idx} className={`bs-trail-item is-${entry.kind}`}>
                    <span className="bs-trail-ico" aria-hidden="true">{glyph}</span>
                    <div className="bs-trail-body">
                      <div className="bs-trail-head">
                        <span className="bs-trail-kind">{kindLabel}</span>
                        {entry.via_agent && <span className="bs-via-tag">助手代查</span>}
                      </div>
                      {href ? (
                        <a className="bs-trail-link" href={href} target="_blank" rel="noopener noreferrer">
                          {entry.host || entry.label || href} ↗
                        </a>
                      ) : (
                        <div className="bs-trail-title">{entry.query || entry.label}</div>
                      )}
                      {entry.excerpt && <p className="bs-trail-excerpt">{entry.excerpt}</p>}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
