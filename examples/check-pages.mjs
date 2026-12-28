// One public article per feed, only on explicit invocation. No model needed.
import { scan } from '../src/catalog.mjs';
import { readMaterial } from '../src/reader.mjs';

const { report, groups } = await scan({ hours: 30 * 24 });
const rows = [];
for (let i = 0; i < groups.length; i += 3) {
  const results = await Promise.all(groups.slice(i, i + 3).map(async ([item], j) => {
    const { id, status } = report.feeds[i + j];
    if (!item) return { id, feed: status, basis: 'no_sample', characters: 0 };
    const { basis, excerpt } = await readMaterial(item);
    return { id, feed: status, basis, characters: Array.from(excerpt ?? '').length };
  }));
  rows.push(...results);
}
console.log(report.checked_at);
console.table(rows);
