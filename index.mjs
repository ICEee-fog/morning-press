import { bounded, scan } from './src/catalog.mjs';
import { createReader } from './src/reader.mjs';
import { balancedCandidates, canonicalizeUrl, curateOutput, curatorPrompt as defaultCuratorPrompt } from './src/selection.mjs';
import { fetchWeather, formatWeatherMasthead } from './src/weather.mjs';

export { feeds, probeFeeds, toOpml } from './src/catalog.mjs';
export { chatCompletions } from './src/chat-completions.mjs';
export { parseFeed } from './src/feed.mjs';
export { canonicalizeUrl, curatorPrompt, chineseCuratorPrompt } from './src/selection.mjs';
export { readArticles, readerPrompt } from './src/reader.mjs';
export { fetchWeather, classifyWmoCode, formatWeatherMasthead } from './src/weather.mjs';
export { isDeliveryWindow, deliveryPrompt, attachReadingTrail } from './src/companion.mjs';

export function issueDate(now, timeZone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function render(date, items, weather) {
  const weatherLine = formatWeatherMasthead(weather);
  const weekday = weatherLine ? ' ' + new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z')) : '';
  const masthead = 'Morning Press · ' + date + weekday + (weatherLine ? ' · ' + weatherLine : '');
  const stories = items.map(({ source, title, summary, url }, i) =>
    [(i + 1) + '. [' + source + '] ' + title, summary && '   ' + summary, '   ' + url].filter(Boolean).join('\n'));
  return [masthead, ...stories].join('\n\n');
}

// Keep the source rotation, but give each available section a headline first.
function bySection(candidates) {
  const used = new Set(), lead = [], rest = [];
  for (const item of candidates) {
    (used.has(item.category) ? rest : lead).push(item);
    used.add(item.category);
  }
  return lead.concat(rest);
}

export async function createEdition({ now = Date.now(), timeZone, count = 4, seenUrls = [], interests = '',
  curate, curatorPrompt = defaultCuratorPrompt, curatorTimeoutMs = 20000, reader,
  weather, weatherCity, weatherTimeoutMs = 8000, weatherFetch, signal, ...options } = {}) {
  const read = reader ? createReader(reader) : null;
  if (!Number.isInteger(count) || count < 1 || count > 45) throw Error('count 须为 1～45 的整数');
  if (typeof interests !== 'string' || interests.length > 2000) throw Error('兴趣须为不超过 2000 字符的文本');
  if (typeof curatorPrompt !== 'string' || !curatorPrompt.trim()) throw Error('选稿提示词须为非空字符串');
  const date = issueDate(now, timeZone);
  const seen = new Set(Array.from(seenUrls, canonicalizeUrl));
  const weatherTask = weather ? Promise.resolve(weather) :
    weatherCity ? fetchWeather(weatherCity, { fetchImpl: weatherFetch, signal, timeoutMs: weatherTimeoutMs }) :
      Promise.resolve(null);
  const { groups, report } = await scan({ ...options, now, signal });
  const candidates = balancedCandidates(groups.map(group => group.map(item =>
    ({ ...item, canonical_url: canonicalizeUrl(item.url) }))), seen);
  const limit = Math.min(count, candidates.length);
  let selected, failure;
  if (limit && curate) {
    // Pass a copy. The caller can choose IDs, never change the backing links.
    const input = { date, item_count: limit, interests, candidates: candidates.map(
      ({ id, source, title, snippet, url, published_at }) => ({ id, source, title, snippet, url, published_at })) };
    try {
      const response = await bounded(step => curate({ prompt: curatorPrompt, input, signal: step }), curatorTimeoutMs, signal);
      selected = curateOutput(response, candidates, limit);
      if (!selected) failure = 'no_valid_items';
    } catch (error) {
      signal?.throwIfAborted();
      failure = error?.name === 'TimeoutError' ? 'timeout' :
        Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? 'http_' + error.status : 'model_error';
    }
  }
  const resolvedWeather = await weatherTask;
  signal?.throwIfAborted();
  const items = (selected || bySection(candidates).slice(0, limit)).map(
    ({ feed_id, source, category, title, summary, snippet, url, published_at }) =>
      ({ feed_id, source, category, title, summary: summary ?? Array.from(snippet).slice(0, 320).join(''), url, published_at }));
  const issue = {
    issue_date: date,
    ...(resolvedWeather ? { weather: resolvedWeather } : {}),
    items,
    rendered_text: items.length ? render(date, items, resolvedWeather) : '',
    meta: { ...report, candidate_count: candidates.length, curator: selected ? 'model' : 'feed',
      ...(failure && { curator_failure: failure }) },
  };
  if (read && items.length) issue.readings = await read(issue, signal);
  return issue;
}
