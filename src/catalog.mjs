import sources from '../feeds.json' with { type: 'json' };
import { publicFeedUrl, fetchFeed, parseFeed } from './feed.mjs';

export const feeds = Object.freeze(sources.map(Object.freeze));

function validate(list) {
  if (!Array.isArray(list) || !list.length || list.length > 30) throw Error('请提供 1～30 个订阅源');
  const ids = new Set();
  for (const source of list) {
    const { id, name, url, category } = source ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(id) || ids.has(id) ||
        typeof name !== 'string' || !name.trim() || name.length > 100 || /[\p{Cc}]/u.test(name) ||
        (category !== undefined && (typeof category !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(category))) ||
        !publicFeedUrl(url) || /[\p{Cc}]/u.test(url)) throw Error('订阅源格式、ID 或网址无效');
    ids.add(id);
  }
}

function escapeXml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function toOpml(list = feeds) {
  validate(list);
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">',
    '  <head><title>Morning Press</title></head>', '  <body>'];
  for (const [category, group] of Object.entries(Object.groupBy(list, feed => feed.category || 'general'))) {
    lines.push('    <outline text="' + escapeXml(category) + '">');
    for (const { name, url } of group) {
      lines.push('      <outline type="rss" text="' + escapeXml(name) + '" xmlUrl="' + escapeXml(url) + '"/>');
    }
    lines.push('    </outline>');
  }
  return [...lines, '  </body>', '</opml>', ''].join('\n');
}

// A caller may supply a model or transport that ignores AbortSignal.
export async function bounded(work, ms, parent) {
  parent?.throwIfAborted();
  const timeout = new AbortController();
  const signal = parent ? AbortSignal.any([parent, timeout.signal]) : timeout.signal;
  const timer = setTimeout(() => timeout.abort(new DOMException('Timed out', 'TimeoutError')), ms);
  let abort;
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try { return await Promise.race([work(signal), stopped]); }
  finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function failure(error) {
  if (error?.name === 'TimeoutError') return 'timeout';
  const http = /^订阅源响应 HTTP (\d{3})$/.exec(error?.message);
  if (http) return 'http_' + http[1];
  if (error?.message?.includes('2 MiB')) return 'too_large';
  return 'unavailable';
}

export async function scan({ feeds: list = feeds, now = Date.now(), hours = 48, signal,
  load = fetchFeed, feedTimeoutMs = 10000 } = {}) {
  validate(list);
  if (!Number.isInteger(hours) || hours < 1 || hours > 8760) throw Error('hours 须为 1～8760 的整数');
  const checked_at = new Date(now).toISOString();
  const results = await Promise.all(list.map(async ({ id, name, url, category = 'general' }) => {
    let raw;
    try { raw = await bounded(step => load(url, step), feedTimeoutMs, signal); }
    catch (error) {
      signal?.throwIfAborted();
      return { report: { id, status: failure(error) }, items: [] };
    }
    let parsed;
    try { parsed = parseFeed(raw.xml, raw.url || url); }
    catch { return { report: { id, status: 'invalid_feed' }, items: [] }; }

    const { items, format, language } = parsed;
    items.sort((a, b) => (b.published_at || '').localeCompare(a.published_at || ''));
    const recent = items.filter(({ published_at }) => {
      if (!published_at) return false;
      const age = (now - Date.parse(published_at)) / 3600000;
      return age <= hours && age >= -12;
    });
    const undated = items.filter(item => !item.published_at);
    return {
      report: {
        id, status: items.length ? 'ok' : 'empty', format, language: language || null,
        entries: items.length, with_snippet: items.filter(item => item.snippet).length,
        in_window: recent.length, undated: undated.length, newest: items[0]?.published_at ?? null,
      },
      items: [...recent, ...undated].map(item => ({ ...item, source: name, feed_id: id, category })),
    };
  }));
  signal?.throwIfAborted();
  return {
    report: { checked_at, hours, feeds: results.map(result => result.report) },
    groups: results.map(result => result.items),
  };
}

export async function probeFeeds(options) {
  return (await scan(options)).report;
}
