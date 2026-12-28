import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachReadingTrail,
  chineseCuratorPrompt,
  classifyWmoCode,
  createEdition,
  deliveryPrompt,
  fetchWeather,
  formatWeatherMasthead,
  isDeliveryWindow,
  readArticles,
} from '../index.mjs';
import { demo } from '../examples/demo.mjs';

const now = Date.parse('2026-12-28T01:30:00Z'); // 09:30 Asia/Shanghai

test('weather fetches via Open-Meteo, formats masthead and fails softly without blocking editions', async () => {
  assert.deepEqual(classifyWmoCode(61), { condition: 'rain', label: '小雨' });
  assert.deepEqual(classifyWmoCode(0), { condition: 'clear', label: '晴朗' });

  const calls = [];
  const weatherFetch = async (url) => {
    calls.push(url);
    if (url.includes('geocoding-api')) {
      return Response.json({ results: [{ name: 'Shanghai', latitude: 31.23, longitude: 121.47 }] });
    }
    return Response.json({
      current: { temperature_2m: 9.4, weather_code: 1 },
      daily: {
        time: ['2026-12-28'],
        weather_code: [61],
        temperature_2m_min: [4.2],
        temperature_2m_max: [12.8],
        precipitation_probability_max: [65],
      },
    });
  };

  const weather = await fetchWeather('上海', { fetchImpl: weatherFetch });
  assert.equal(weather.city, '上海');
  assert.equal(weather.display_name, 'Shanghai');
  assert.equal(weather.condition, 'rain');
  assert.equal(weather.label, '小雨');
  assert.equal(weather.temp_c, 9);
  assert.equal(weather.temp_min_c, 4);
  assert.equal(weather.temp_max_c, 13);
  assert.equal(weather.precip_prob_pct, 65);
  assert.equal(formatWeatherMasthead(weather), 'Shanghai: Rain, 4–13°C (now 9°C, rain 65%)');
  assert.equal(calls.length, 2);

  const issue = await createEdition({ ...demo, now, timeZone: 'Asia/Shanghai', weatherCity: '上海', weatherFetch });
  assert.equal(issue.weather.display_name, 'Shanghai');
  assert.match(issue.rendered_text, /^Morning Press · 2026-12-28 Mon · Shanghai: Rain, 4–13°C \(now 9°C, rain 65%\)/);

  // Weather failure never breaks edition generation
  const offline = await createEdition({
    ...demo, now, timeZone: 'Asia/Shanghai', weatherCity: '上海',
    weatherFetch: async () => { throw Error('offline'); },
  });
  assert.equal(offline.weather, undefined);
  assert.match(offline.rendered_text, /^Morning Press · 2026-12-28\n/);

  // Timeout fails softly to null
  assert.equal(await fetchWeather('上海', { fetchImpl: () => new Promise(() => {}), timeoutMs: 15 }), null);
  assert.equal(await fetchWeather('   '), null);
});

test('delivery window and gentle delivery prompt respect companion rhythm', async () => {
  // 09:30 Asia/Shanghai
  assert.equal(isDeliveryWindow({ now, timeZone: 'Asia/Shanghai', earliestHour: 8 }), true);
  assert.equal(isDeliveryWindow({ now, timeZone: 'Asia/Shanghai', earliestHour: 10 }), false);
  assert.equal(isDeliveryWindow({ now, timeZone: 'Asia/Shanghai', earliestHour: 8, latestHour: 9 }), false);
  assert.equal(isDeliveryWindow({ now, timeZone: 'Asia/Shanghai', earliestHour: 8, latestHour: 12 }), true);
  assert.throws(() => isDeliveryWindow({ earliestHour: 24 }));
  assert.throws(() => isDeliveryWindow({ earliestHour: 10, latestHour: 9 }));

  const issue = await createEdition({ ...demo, now, timeZone: 'Asia/Shanghai' });
  const quietPrompt = deliveryPrompt(issue);
  assert.match(quietPrompt, /〔今日晨报〕/);
  assert.match(quietPrompt, /由你自己决定/);
  assert.match(quietPrompt, /不要假设自己读过原文/);
  assert.match(quietPrompt, /屋顶望远镜/);

  const browsePrompt = deliveryPrompt(issue, { canBrowse: true });
  assert.match(browsePrompt, /网页工具细读/);
  assert.equal(deliveryPrompt({ rendered_text: '' }), '');
});

test('attachReadingTrail marks opened stories via canonical URL and derives from small-model readings', async () => {
  const issue = await createEdition({ ...demo, now, timeZone: 'Asia/Shanghai' });
  const targetUrl = issue.items[1].url;

  const withReads = attachReadingTrail(issue, [
    { kind: 'fetch', url: targetUrl + '?utm_source=test#top', host: 'city.example.org', label: '打开网页' },
    { kind: 'search', query: '旧车站 夜间图书馆', label: '搜索网页' },
    { kind: 'agent', label: '派出助手' },
  ]);
  assert.equal(withReads.items[0].opened, false);
  assert.equal(withReads.items[1].opened, true);
  assert.equal(withReads.read_count, 1);
  assert.equal(withReads.search_count, 1);
  assert.equal(withReads.agent_count, 1);

  const fromReadings = attachReadingTrail({
    ...issue,
    readings: [
      { number: 1, url: issue.items[0].url, basis: 'article_excerpt', note: '周末晚上可以预约上屋顶。' },
      { number: 2, url: issue.items[1].url, basis: 'feed_only', note: '只有摘要。' },
    ],
  });
  assert.equal(fromReadings.items[0].opened, true);
  assert.equal(fromReadings.items[1].opened, false);
  assert.equal(fromReadings.read_count, 1);
  assert.equal(fromReadings.reads[0].excerpt, '周末晚上可以预约上屋顶。');
});

test('custom curatorPrompt and reader prompt allow Chinese or bespoke companion styles', async () => {
  let seenCuratorPrompt, seenReaderPrompt;
  const issue = await createEdition({
    ...demo,
    now,
    timeZone: 'Asia/Shanghai',
    curatorPrompt: chineseCuratorPrompt,
    curate({ prompt }) {
      seenCuratorPrompt = prompt;
      return { items: [{ id: 1, title: '屋顶望远镜重开', summary: '本周五起夜间可以去看月球环形山。' }] };
    },
  });
  assert.equal(seenCuratorPrompt, chineseCuratorPrompt);
  assert.equal(issue.items[0].title, '屋顶望远镜重开');

  const [report] = await readArticles(issue, {
    numbers: [1],
    prompt: '用两句温柔的话转述这条新闻。',
    transport: { resolve: async () => [], connect: async () => { throw Error('offline'); } },
    summarize({ prompt }) {
      seenReaderPrompt = prompt;
      return '屋顶望远镜这周五晚上又开了，晴天能看到月球环形山。';
    },
  });
  assert.equal(seenReaderPrompt, '用两句温柔的话转述这条新闻。');
  assert.match(report.note, /月球环形山/);
});
