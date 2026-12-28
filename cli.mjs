#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createEdition, chatCompletions, probeFeeds, toOpml, readArticles } from './index.mjs';
import { archiveDaily } from './src/daily.mjs';
import { demo } from './examples/demo.mjs';

const help = `Morning Press · Node.js 24+
  node cli.mjs demo                    离线示例
  node cli.mjs probe [--json]          检查订阅、摘要覆盖和时效
  node cli.mjs opml                    输出 OPML
  node cli.mjs [--json] [--count 4]    生成晨报，默认不调用模型
  --feeds file.json                     读取自己的源清单
  --hours 48                            回看小时数，另容忍 12 小时快钟
  --daily                               归档到 .morning-press/，当天已有则跳过
  --timezone Asia/Shanghai              指定刊期时区，默认本机时区
  --weather Shanghai                    可选：给报头附上今日天气（Open-Meteo，免密钥）
  --ai                                  用 PRESS_API_URL、PRESS_MODEL 选稿
                                        可选 PRESS_API_KEY、PRESS_INTERESTS
  --read 1,3                            让单独的读报模型查阅指定稿件
  --issue file.json                     配合 --read 读取已有晨报，不重新编报`;

function customFeeds(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error('请检查 --feeds 指定的 JSON 文件'); }
}

async function readSaved(path, reader) {
  let issue;
  try { issue = JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error('请检查 --issue 指定的晨报 JSON 文件'); }
  return { ...issue, readings: await readArticles(issue, reader) };
}

async function main() {
  const flag = { type: 'boolean' }, value = { type: 'string' };
  const { values: args, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { ...flag, short: 'h' }, json: flag, daily: flag, ai: flag,
    feeds: value, hours: value, count: value, timezone: value, weather: value, read: value, issue: value,
  } });
  if (args.help) return console.log(help);
  const action = positionals[0];
  if (positionals.length > 1 || (action && !['probe', 'opml', 'demo'].includes(action))) throw Error(help);
  if (action && (args.ai || args.daily)) throw Error('--ai 和 --daily 只用于生成真实晨报');
  if (action && (args.read !== undefined || args.issue !== undefined)) throw Error('请在编报命令或已有晨报上使用 --read');
  if (args.issue !== undefined && (args.read === undefined ||
      Object.keys(args).some(key => !['issue', 'read', 'json'].includes(key))))
    throw Error('--issue 需要 --read，可选 --json，不能同时编报');
  if (action === 'demo' && args.feeds !== undefined) throw Error('离线示例仅使用自带的虚构新闻');
  const options = {
    feeds: args.feeds === undefined ? undefined : customFeeds(args.feeds),
    hours: Number(args.hours ?? 48), count: Number(args.count ?? 4), timeZone: args.timezone,
    weatherCity: args.weather,
  };
  if (action === 'opml') return process.stdout.write(toOpml(options.feeds));
  if (action === 'probe') {
    const report = await probeFeeds(options);
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else console.table(report.feeds);
    if (!report.feeds.every(feed => feed.status === 'ok')) process.exitCode = 1;
    return;
  }
  if (action === 'demo') Object.assign(options, demo);
  if (args.read !== undefined) {
    const env = process.env;
    options.reader = {
      numbers: args.read.split(',').map(Number), endpoint: env.PRESS_READER_API_URL,
      model: env.PRESS_READER_MODEL, apiKey: env.PRESS_READER_API_KEY,
    };
  }
  if (args.ai) {
    const env = process.env;
    options.curate = chatCompletions({ endpoint: env.PRESS_API_URL, model: env.PRESS_MODEL, apiKey: env.PRESS_API_KEY });
    options.interests = env.PRESS_INTERESTS ?? '';
  }
  const issue = args.issue !== undefined ? await readSaved(args.issue, options.reader) :
    args.daily ? await archiveDaily('.morning-press', options) : await createEdition(options);
  if (!issue) return;
  if (issue.meta?.curator_failure) console.error('选稿失败，已采用订阅摘要。', issue.meta.curator_failure);
  if (args.json) console.log(JSON.stringify(issue, null, 2));
  else if (issue.items.length) {
    if (args.issue === undefined) console.log(issue.rendered_text);
    const labels = { article_excerpt: '网页片段', search_snippets: '搜索摘要', feed_only: '仅晨报摘要' };
    for (const { number, basis, note, url, references = [] } of issue.readings ?? []) {
      if (note) console.log(['\n代读第 ' + number + ' 条 · ' + labels[basis], note, url, ...references].join('\n'));
    }
  }
  for (const line of issue.readings ?? []) {
    if (line.failure) console.error('第 ' + line.number + ' 条代读失败，原晨报保留。', line.failure);
  }
  if (args.issue !== undefined && !issue.readings.some(row => row.note)) process.exitCode = 1;
  if (!issue.items.length) {
    console.error('本次没有可用新稿。可运行 node cli.mjs probe 检查，或用 --hours 扩大范围。');
    process.exitCode = 1;
  }
}
main().catch(error => {
  console.error(error.code?.startsWith('ERR_PARSE_ARGS') ? help : error.message);
  process.exitCode = 1;
});
