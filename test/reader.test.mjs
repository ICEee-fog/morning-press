import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEdition, readArticles, chatCompletions } from '../index.mjs';
import { demo } from '../examples/demo.mjs';

const paper = await createEdition(demo);
const response = (content) => Response.json({ choices: [{ message: { content } }] });
const text = 'This is a long paragraph with verifiable details from an article. '.repeat(130);
const html = '<nav>menu</nav><article><script>irrelevant</script><p>' + text + '</p></article>';
const page = (statusCode, data, headers = {}) => Object.assign(Readable.from([Buffer.from(data)]), {
  statusCode, headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
});
const transport = {
  resolve: async () => [{ address: '93.184.216.34', family: 4 }],
  connect: async () => page(200, html),
};

test('CLI reading uses a saved edition without changing it or borrowing editor credentials', t => {
  const dir = mkdtempSync(join(tmpdir(), 'press-reader-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'paper.json');
  const saved = JSON.stringify(paper);
  writeFileSync(path, saved);
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  const run = (env, ...args) => spawnSync(process.execPath, [cli, '--issue', path, '--json', ...args],
    { cwd: dir, encoding: 'utf8', env });
  const missing = run({ PRESS_MODEL: 'editor', PRESS_API_URL: 'https://example.org/chat', PRESS_API_KEY: 'editor-key' }, '--read', '1');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /PRESS_READER_MODEL/);
  assert.doesNotMatch(missing.stderr, /editor-key/);
  const result = run({ PRESS_READER_MODEL: 'small', PRESS_READER_API_URL: 'https://example.org/chat' }, '--read', '5');
  assert.equal(result.status, 1);
  const value = JSON.parse(result.stdout);
  assert.deepEqual(value.readings, [{ number: 5, failure: 'unavailable' }]);
  assert.equal(value.rendered_text, paper.rendered_text);
  assert.equal(readFileSync(path, 'utf8'), saved);
  assert.match(run({}, '--daily', '--read', '1').stderr, /不能同时编报/);
});

test('reader has its own model and key, sees only the selected article and returns a bounded note', async () => {
  const calls = [];
  const curate = chatCompletions({
    endpoint: 'https://editor.example.org/v1/chat/completions', model: 'editor', apiKey: 'editor-key',
    fetchImpl(url, req) {
      calls.push({ url, req });
      return response(JSON.stringify({ items: [{ id: 2, title: 'News', summary: 'Short.' }] }));
    },
  });
  const issue = await createEdition({ ...demo, curate, interests: 'private preference', reader: {
    numbers: [1], transport, model: 'small', apiKey: 'reader-key', endpoint: 'https://reader.example.org/chat',
    fetchImpl(url, req) {
      calls.push({ url, req });
      return response('A concise reading. https://invented.example.org');
    },
  } });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].req.headers.Authorization, 'Bearer editor-key');
  const { url, req } = calls[1];
  assert.equal(url.host, 'reader.example.org');
  assert.equal(req.headers.Authorization, 'Bearer reader-key');
  assert.equal(req.redirect, 'error');
  const body = JSON.parse(req.body);
  assert.equal(body.model, 'small');
  assert.equal(body.tools, undefined);
  assert.doesNotMatch(req.body, /editor-key|private preference|irrelevant|orbit.example.org/);
  const input = JSON.parse(body.messages[1].content);
  assert.equal(input.excerpt.length, 6000);
  assert.equal(input.story.url, paper.items[1].url);
  assert.deepEqual(issue.readings, [{ number: 1, url: paper.items[1].url, basis: 'article_excerpt', note: 'A concise reading.' }]);
  assert.doesNotMatch(JSON.stringify(issue), /verifiable details|invented.example.org|reader-key|private preference/);
});

test('article links are fixed by edition number and private redirect targets are not contacted', async () => {
  const hits = [];
  const reports = await readArticles(paper, { numbers: [2, 1], summarize: () => 'note',
    transport: { ...transport, connect: async url => {
      hits.push(url.href);
      return url.pathname === '/books' ? page(302, '', { location: 'http://127.0.0.1/data' }) : page(200, html);
    } },
  });
  assert.deepEqual(hits, [paper.items[1].url, paper.items[0].url]);
  assert.deepEqual(reports.map(r => r.basis), ['feed_only', 'article_excerpt']);
  for (const numbers of [[0], [-1], [2, 2], [], [1, 2, 3, 4], ['1']])
    await assert.rejects(readArticles(paper, { numbers, summarize() {} }), /稿件编号/);
  assert.deepEqual(await readArticles(paper, { numbers: [7], summarize: () => 'x' }),
    [{ number: 7, failure: 'unavailable' }]);
});

test('missing article text can use bounded search excerpts supplied by the app', async () => {
  let query, input;
  const [report] = await readArticles(paper, { numbers: [1],
    transport: { ...transport, connect: () => page(200, '<p>Subscribe to continue reading</p>') },
    search(title) {
      query = title;
      return ['http://127.0.0.1/x', ...['a','a','b','c','d'].map(x => 'https://example.org/' + x)]
        .map(url => ({ url, snippet: text }));
    },
    summarize(request) { input = request.input; return 'Notes'; },
  });
  assert.equal(query, paper.items[0].title);
  assert.equal(report.basis, 'search_snippets');
  assert.deepEqual(report.references, ['a','b','c'].map(x => 'https://example.org/' + x));
  assert.equal(input.snippets[0].snippet.length, 500);
  assert.equal(input.excerpt, undefined);
  assert.doesNotMatch(JSON.stringify(report), /verifiable details/);
});

test('unavailable pages, search failure and unsupported media fall back honestly', async () => {
  for (const connect of [() => page(403, html), () => page(200, html, { 'content-type': 'application/pdf' }),
    () => page(200, '<p>short</p>'), () => new Promise(() => {})]) {
    const [report] = await readArticles(paper, { numbers: [1], transport: { ...transport, connect },
      search() { throw Error('search-key'); }, pageTimeoutMs: 15, summarize: ({ input }) => input.basis });
    assert.equal(report.basis, 'feed_only');
    assert.equal(report.note, 'feed_only');
  }
});

test('model failure keeps the issue intact, cancellation stops the task and unconfigured readers make no calls', async () => {
  const before = JSON.stringify(paper);
  const reader = { numbers: [1], transport };
  const [report] = await readArticles(paper, { ...reader, summarize() { throw Error('do not return'); } });
  assert.equal(report.failure, 'model_error');
  assert.doesNotMatch(JSON.stringify(report), /do not return/);
  const [slow] = await readArticles(paper, { ...reader, modelTimeoutMs: 15, summarize: () => new Promise(() => {}) });
  assert.equal(slow.failure, 'timeout');
  assert.equal(JSON.stringify(paper), before);
  const controller = new AbortController();
  await assert.rejects(readArticles(paper, { ...reader, signal: controller.signal, summarize() {
    controller.abort();
    return new Promise(() => {});
  } }), { name: 'AbortError' });
  await assert.rejects(readArticles(paper, reader), /PRESS_READER_MODEL/);
  assert.equal(paper.readings, undefined);
});
