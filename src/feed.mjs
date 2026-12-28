import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const nonPublic = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
]) nonPublic.addSubnet(network, prefix, 'ipv4');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]])
  nonPublic.addSubnet(network, prefix, 'ipv6');

export function publicAddress(address) {
  const version = isIP(address);
  if (version === 4) return !nonPublic.check(address, 'ipv4');
  return version === 6 && globalV6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6');
}

export function articleUrl(value, base) {
  const url = typeof value === 'string' && value.trim() && value.length <= 2048 ? URL.parse(value, base) : null;
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
}

export function publicFeedUrl(value) {
  const url = articleUrl(value);
  if (!url) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host)) return publicAddress(host) ? url : null;
  return host.includes('.') && !/\.(?:local|localhost|internal|home\.arpa)$/.test(host) ? url : null;
}

const MAX_BYTES = 2 * 1024 * 1024;
const redirects = new Set([301, 302, 303, 307, 308]);
const feedTypes = 'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml, text/xml';
const pageTypes = 'text/html, application/xhtml+xml, text/plain';

function open(url, address, signal, accept) {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const headers = { 'User-Agent': 'MorningPress/0.2', Accept: accept };
  return new Promise((resolve, reject) => {
    request(url, { agent: false, headers, signal, family: address.family,
      lookup: (_host, _options, callback) => callback(null, address.address, address.family),
    }, resolve).once('error', reject).end();
  });
}

export async function fetchFeed(raw, signal, transport) {
  const { text, url } = await publicText(raw, signal, feedTypes, transport);
  return { xml: text, url };
}

export function fetchPage(raw, signal, transport) {
  return publicText(raw, signal, pageTypes, transport);
}

async function publicText(raw, signal, accept, { resolve = lookup, connect = open } = {}) {
  let next = raw;
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    const url = publicFeedUrl(next);
    if (!url) throw Error('订阅源须为公开 HTTP(S) 地址');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const family = isIP(host);
    const addresses = family ? [{ address: host, family }] : await resolve(host, { all: true });
    signal.throwIfAborted();
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw Error('订阅源解析到非公开地址');
    const response = await connect(url, addresses[0], signal, accept);
    try {
      if (redirects.has(response.statusCode) && response.headers.location) {
        next = new URL(response.headers.location, url).href;
        continue;
      }
      if (response.statusCode !== 200) throw Error(`订阅源响应 HTTP ${response.statusCode}`);
      const type = (response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (accept === pageTypes && !pageTypes.split(', ').includes(type)) throw Error('网页格式不支持');
      if (Number(response.headers['content-length']) > MAX_BYTES) throw Error('订阅源超过 2 MiB');
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) throw Error('订阅源超过 2 MiB');
        chunks.push(chunk);
      }
      return { text: Buffer.concat(chunks).toString('utf8'), type, url: url.href };
    } finally { response.destroy(); }
  }
  throw Error('订阅源跳转过多');
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (value) => value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, key) => {
  if (Object.hasOwn(entities, key)) return entities[key];
  if (!key.startsWith('#')) return entity;
  const hex = /^#x/i.test(key);
  const point = parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : '\uFFFD';
});
export const clean = (value) => decode(value).replace(/<[^<>]*>/g, ' ').replace(/[\s\p{Cc}]+/gu, ' ').trim();
const limit = (text, n) => Array.from(text).slice(0, n).join('');
const localName = (name) => name.split(':').at(-1).toLowerCase();
const textOf = (node) => node?.parts.map((part) => typeof part === 'string' ? part : textOf(part)).join('') ?? '';
const child = (node, ...names) => names.map((name) => node?.children.find((item) => item.name === name)).find(Boolean);
const attr = (attributes, name) => attributes[name] || '';
const attrs = (raw) => Object.fromEntries(Array.from(raw.matchAll(/\s([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
  ([, key, dbl, single]) => [key.toLowerCase(), decode(dbl ?? single)]));

// Subset needed by feed formats. Declarations never load or expand entities.
function readXml(xml) {
  const root = { children: [], parts: [] }, stack = [root];
  const tokens = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/?[\w:.-]+(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+/gy;
  let nodes = 0;
  while (tokens.lastIndex < xml.length) {
    const match = tokens.exec(xml);
    if (!match) throw Error('订阅源 XML 无效');
    const [token] = match, current = stack.at(-1);
    if (token.startsWith('<?') || token.startsWith('<!--')) continue;
    if (token.startsWith('<![CDATA[')) { current.parts.push(token.slice(9, -3)); continue; }
    if (token.startsWith('</')) {
      if (stack.length < 2 || token.slice(2, -1).trim() !== current.tag) throw Error('订阅源 XML 标签不匹配');
      stack.pop();
      continue;
    }
    if (token.startsWith('<')) {
      const [, tag, remaining] = /^<([\w:.-]+)([\s\S]*)>$/.exec(token);
      if (++nodes > 20000 || stack.length > 64) throw Error('订阅源 XML 结构超出上限');
      const node = { tag, name: localName(tag), attributes: attrs(remaining), children: [], parts: [] };
      current.children.push(node);
      current.parts.push(node);
      if (!remaining.endsWith('/')) stack.push(node);
      continue;
    }
    if (stack.length === 1 && token.trim()) throw Error('订阅源 XML 无效');
    current.parts.push(decode(token));
  }
  if (stack.length !== 1 || root.children.length !== 1) throw Error('订阅源 XML 无效');
  return root.children[0];
}

export function parseFeed(xml, base) {
  if (typeof xml !== 'string' || Buffer.byteLength(xml) > MAX_BYTES) throw Error('订阅源须为 2 MiB 以内的 XML');
  const root = readXml(xml);
  const format = { feed: 'atom', rss: 'rss', rdf: 'rdf' }[root.name];
  if (!format) throw Error('仅支持 RSS、Atom 或 RDF 订阅源');
  const channel = format === 'atom' ? root : child(root, 'channel');
  if (!channel) throw Error('订阅源缺少频道');
  const entries = format === 'rdf' ? root.children : channel.children;
  const declared = clean(textOf(child(channel, 'language'))) || attr(channel.attributes, 'xml:lang') || attr(root.attributes, 'xml:lang');
  const language = /^[a-z0-9_-]{1,35}$/i.test(declared) ? declared : '';
  const rootBase = articleUrl(attr(root.attributes, 'xml:base'), base)?.href || base;
  const channelBase = channel === root ? rootBase : articleUrl(attr(channel.attributes, 'xml:base'), rootBase)?.href || rootBase;
  const items = [];
  for (const item of entries) {
    if (item.name !== (format === 'atom' ? 'entry' : 'item')) continue;
    const links = item.children.filter((node) => node.name === 'link');
    const link = format === 'atom' ? links.find((node) => attr(node.attributes, 'href') &&
      (!attr(node.attributes, 'rel') || attr(node.attributes, 'rel') === 'alternate')) ??
      links.find((node) => attr(node.attributes, 'href')) : links[0];
    const target = format === 'atom' ? link && attr(link.attributes, 'href') :
      textOf(link).trim() || (format === 'rdf' ? attr(item.attributes, 'rdf:about') : '');
    const itemBase = articleUrl(attr(item.attributes, 'xml:base'), format === 'rdf' ? rootBase : channelBase)?.href ||
      (format === 'rdf' ? rootBase : channelBase);
    const linkBase = link ? articleUrl(attr(link.attributes, 'xml:base'), itemBase)?.href || itemBase : itemBase;
    const url = articleUrl(target, linkBase);
    const title = limit(clean(textOf(child(item, 'title'))), 300);
    if (!url || !publicFeedUrl(url.href) || !title) continue;
    const snippet = limit(clean(textOf(child(item, 'summary', 'description', 'encoded', 'content'))), 400);
    const date = Date.parse(textOf(child(item, 'pubdate', 'published', 'updated', 'date')));
    items.push({ title, url: url.href, snippet, published_at: Number.isFinite(date) ? new Date(date).toISOString() : null });
  }
  return { format, language, title: limit(clean(textOf(child(channel, 'title'))), 128), items };
}
