import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createEdition, issueDate } from '../index.mjs';

function readIssue(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// The archive is the destination. A remote messenger needs its own receipt.
export async function archiveDaily(dir, { now = Date.now(), ...options } = {}) {
  const date = issueDate(now, options.timeZone);
  const file = join(dir, date + '.json');
  if (readIssue(file)) return null;
  const seenUrls = [];
  for (let day = 1; day <= 7; day++) {
    const previous = new Date(Date.parse(date) - day * 86400000).toISOString().slice(0, 10);
    const issue = readIssue(join(dir, previous + '.json'));
    if (issue) seenUrls.push(...issue.items.map(item => item.url));
  }
  const edition = await createEdition({ ...options, now, seenUrls });
  if (!edition.items.length) return edition;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, '.' + randomUUID() + '.tmp');
  writeFileSync(temp, JSON.stringify(edition, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    // Atomically publish only a complete file, without replacing another run's edition.
    linkSync(temp, file);
    return edition;
  } catch (error) {
    if (error.code === 'EEXIST') return null;
    throw error;
  } finally { unlinkSync(temp); }
}
