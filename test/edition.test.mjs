import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEdition, chatCompletions, canonicalizeUrl } from '../index.mjs';
import { archiveDaily } from '../src/daily.mjs';
import { demo } from '../examples/demo.mjs';

const now = Date.parse('2026-01-31T20:00:00Z');
const options = { ...demo, now, timeZone: 'Asia/Shanghai' };
const day = 86400000;
const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

test('demo works in another directory with no API setup or installation', () => {
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], { cwd: tmpdir(), encoding: 'utf8', env: {} });
  const issue = JSON.parse(run('demo', '--json', '--count', '2'));
  assert.equal(issue.meta.curator, 'feed');
  assert.deepEqual(issue.items.map(item => item.feed_id), ['orbit', 'city']);
  assert.match(run('demo'), /Morning Press/);
  assert.equal(run('opml'), readFileSync(new URL('../feeds.opml', import.meta.url), 'utf8'));
});

test('feed-only edition covers available sections and prefers distinct sources', async () => {
  const more = { id: 'third', name: 'Third', url: 'https://other.example.org/rss', category: 'tech' };
  const issue = await createEdition({ ...options, feeds: [...options.feeds, more] });
  assert.equal(issue.issue_date, '2026-02-01');
  assert.equal(issue.meta.curator, 'feed');
  assert.deepEqual(issue.items.map(item => item.feed_id), ['orbit', 'third', 'city', 'orbit']);
  assert.match(issue.rendered_text, /屋顶望远镜/);
});

test('time window, future skew, previous editions and same-batch tracking links are handled before selection', async () => {
  const links = [['old', -49], ['future', 13], ['a?utm_source=x', 2], ['a#new', 1], ['past?b=1', -1], ['b', -48]];
  const xml = '<rss><channel>' + links.map(([path, h]) => '<item><title>News</title><link>/' + path +
    '</link><pubDate>' + new Date(now + h * 3600000).toISOString() + '</pubDate></item>').join('') + '</channel></rss>';
  const issue = await createEdition({ ...options, feeds: [options.feeds[0]], load: () => ({ xml }),
    seenUrls: ['https://orbit.example.org/past/?b=1&ref=other'] });
  assert.equal(issue.meta.feeds[0].in_window, 4);
  assert.deepEqual(issue.items.map(item => canonicalizeUrl(item.url)),
    ['https://orbit.example.org/a', 'https://orbit.example.org/b']);
  assert.equal(issue.items[0].url, 'https://orbit.example.org/a?utm_source=x');
});

test('custom editor picks valid IDs, cannot replace links, and short editions stay short', async () => {
  const pick = { id: '2', title: 'Selected', summary: 'A brief report.', url: 'https://fake.example.org' };
  const issue = await createEdition({ ...options, interests: 'Libraries', curate({ input }) {
    input.candidates[1].url = pick.url;
    return { items: [{ ...pick, id: 900 }, { ...pick, summary: '   ' }, pick, { ...pick, title: 'Duplicate' }] };
  } });
  assert.equal(issue.meta.curator, 'model');
  assert.equal(issue.items.length, 1);
  assert.equal(issue.items[0].url, 'https://city.example.org/books');
  assert.doesNotMatch(JSON.stringify(issue), /fake\.example|Duplicate|Libraries/);
});

test('opt-in Chat Completions adapter only sends editor input and accepts fenced JSON', async () => {
  let captured;
  const curate = chatCompletions({ endpoint: 'http://127.0.0.1:8080/custom', model: 'local', fetchImpl: async (url, init) => {
    captured = { url, ...init, body: JSON.parse(init.body) };
    const content = '\x60\x60\x60json\n{"items":[{"id":1,"title":"Headline","summary":"Text"}]}\n\x60\x60\x60';
    return Response.json({ choices: [{ message: { content } }] });
  } });
  const issue = await createEdition({ ...options, curate, interests: 'Science' });
  assert.equal(captured.url.pathname, '/custom');
  assert.equal(captured.redirect, 'error');
  assert.equal(captured.headers.Authorization, undefined);
  assert.deepEqual(Object.keys(captured.body).sort(), ['messages', 'model', 'stream']);
  assert.equal(JSON.parse(captured.body.messages[1].content).interests, 'Science');
  assert.equal(issue.items[0].title, 'Headline');
  assert.throws(() => chatCompletions({ endpoint: 'http://not-local.example.org', model: 'm' }), /HTTPS/);
});

test('invalid output, HTTP errors and timeouts fall back without logging secrets', async () => {
  const settings = { endpoint: 'https://api.example.org/chat/completions', model: 'm', apiKey: 'private-key' };
  const http = chatCompletions({ ...settings, fetchImpl: () => new Response('private-body', { status: 503 }) });
  const cut = chatCompletions({ ...settings, fetchImpl: () => Response.json({ choices: [
    { finish_reason: 'length', message: { content: '{"items":[{"id":1,"title":"x","summary":"x"}]}' } },
  ] }) });
  for (const [curate, reason] of [[http, 'http_503'], [cut, 'no_valid_items'], [() => ({}), 'no_valid_items'],
    [() => { throw Error('private-key'); }, 'model_error'], [() => new Promise(() => {}), 'timeout']]) {
    const issue = await createEdition({ ...options, curate, curatorTimeoutMs: 50 });
    assert.equal(issue.items.length, 4);
    assert.equal(issue.meta.curator_failure, reason);
    assert.doesNotMatch(JSON.stringify(issue), /private-key|private-body/);
  }
});

test('no news skips the editor and parent cancellation stops the whole job', async () => {
  let called = false;
  const issue = await createEdition({ ...options, load: () => ({ xml: '<rss><channel/></rss>' }),
    curate: () => { called = true; } });
  assert.equal(called, false);
  assert.equal(issue.rendered_text, '');
  const controller = new AbortController();
  await assert.rejects(createEdition({ ...options, signal: controller.signal, curate() {
    controller.abort();
    return new Promise(() => {});
  } }), { name: 'AbortError' });
});

test('daily archive commits one complete issue, skips repeats, retries empty days and expires after seven days', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'press-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const results = await Promise.all([archiveDaily(dir, options), archiveDaily(dir, options)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(readdirSync(dir), ['2026-02-01.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, '2026-02-01.json'), 'utf8')), results.find(Boolean));
  let called = false;
  assert.equal(await archiveDaily(dir, { ...options, load() { called = true; } }), null);
  assert.equal(called, false);
  const later = { ...options, now: now + day * 7 };
  assert.equal((await archiveDaily(dir, later)).items.length, 0);
  assert.equal(readdirSync(dir).length, 1);
  assert.equal((await archiveDaily(dir, { ...later, load: async url =>
    ({ xml: (await demo.load(url)).xml.replace('/roof', '/fresh') }) })).items.length, 1);
  assert.equal((await archiveDaily(dir, { ...options, now: now + day * 8 })).items.length, 4);
});
