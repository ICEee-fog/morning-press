import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { feeds, parseFeed, probeFeeds, toOpml } from '../index.mjs';
import { fetchFeed } from '../src/feed.mjs';
import snapshot from '../feed-check.json' with { type: 'json' };

const base = 'https://news.example.org/';
const source = { id: 'paper', name: 'Paper', url: base };
const rss = '<rss><channel><language>en-US</language><item><title>A &amp; B</title><link>/a</link>' +
  '<description><![CDATA[<b>Test</b> news]]></description></item></channel></rss>';

test('OPML and probe snapshot cover the catalog, XML attributes are escaped', () => {
  assert.equal(toOpml(), readFileSync(new URL('../feeds.opml', import.meta.url), 'utf8'));
  assert.deepEqual(snapshot.feeds.map(f => f.id), feeds.map(f => f.id));
  assert.match(toOpml([{ ...source, name: 'X & "Y"', url: base + '?a=b&c=d' }]), /X &amp; &quot;Y&quot;.*a=b&amp;c=d/);
  assert.throws(() => toOpml([source, source]));
  assert.throws(() => toOpml([{ ...source, url: 'http://127.0.0.1' }]));
});

test('RSS, Atom and RDF retain original public article links and plain text', () => {
  assert.deepEqual(parseFeed(rss, base).items, [
    { title: 'A & B', url: base + 'a', snippet: 'Test news', published_at: null },
  ]);
  const atom = parseFeed('<feed xml:lang="zh" xml:base="/stories/"><entry><title>一</title>' +
    '<link href="/feed" rel="self"/><link rel="alternate" href="a?x=1&amp;y=2"/>' +
    '<updated>2026-01-01T00:00:00Z</updated><summary>简讯</summary></entry></feed>', base);
  assert.equal(atom.language, 'zh');
  assert.equal(atom.items[0].url, base + 'stories/a?x=1&y=2');
  assert.equal(atom.items[0].published_at, '2026-01-01T00:00:00.000Z');
  const rdf = parseFeed('<rdf:RDF><channel/><item rdf:about="/news"><title>Story</title></item></rdf:RDF>', base);
  assert.equal(rdf.items[0].url, base + 'news');
  assert.equal(parseFeed(rss.replace('/a<', 'http://[::1]/<'), base).items.length, 0);
  for (const xml of ['<!DOCTYPE rss>' + rss, '<rss></feed>', '<tag>'.repeat(70), '<html/>'])
    assert.throws(() => parseFeed(xml, base));
});

test('DNS validation pins the address and runs again after redirects, with a body limit', async () => {
  const signal = AbortSignal.timeout(1000);
  const address = { address: '93.184.216.34', family: 4 };
  const resolve = async () => [address];
  const response = (statusCode, headers, data = '') =>
    Object.assign(Readable.from([Buffer.from(data)]), { statusCode, headers });
  const hits = [];
  const load = async (url, pinned) => {
    hits.push(url.href);
    assert.deepEqual(pinned, address);
    return response(302, { location: 'https://other.example.org/news' });
  };
  await assert.rejects(fetchFeed(base, signal, { connect: load, resolve: async host =>
    host === 'news.example.org' ? [address] : [address, { address: '10.0.0.1', family: 4 }] }), /非公开/);
  assert.deepEqual(hits, [base]);
  for (const url of ['http://localhost/', 'https://user:password@example.org/', 'file:///test', 'http://[::ffff:127.0.0.1]/'])
    await assert.rejects(fetchFeed(url, signal, { resolve, connect: load }), /公开/);
  assert.deepEqual(hits, [base]);
  await assert.rejects(fetchFeed(base, signal, { resolve, connect: () => response(200, {}, Buffer.alloc(2097153)) }), /2 MiB/);
});

test('probe separates old stories, undated items, malformed responses and timeouts', async () => {
  const list = ['old','undated','bad','slow','down'].map(id => ({ ...source, id, url: base + id }));
  const result = await probeFeeds({ now: Date.UTC(2026, 0, 1), feeds: list, feedTimeoutMs: 20, load: async url => {
    if (url.endsWith('slow')) return new Promise(() => {});
    if (url.endsWith('down')) throw Error('secret');
    if (url.endsWith('bad')) return { xml: '<html/>' };
    return { xml: url.endsWith('old') ? rss.replace('</item>', '<pubDate>2025-01-01</pubDate></item>') : rss };
  } });
  assert.deepEqual(result.feeds.map(f => f.status), ['ok', 'ok', 'invalid_feed', 'timeout', 'unavailable']);
  assert.equal(result.feeds[0].in_window, 0);
  assert.equal(result.feeds[0].with_snippet, 1);
  assert.equal(result.feeds[1].undated, 1);
  assert.doesNotMatch(JSON.stringify(result), /secret|Test news/);
});
