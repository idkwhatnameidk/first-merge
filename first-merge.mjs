#!/usr/bin/env node
// first-merge: find open issues in projects that really merge outside contributions.
import { pathToFileURL } from 'node:url';

const API = 'https://api.github.com';
const DAY = 86_400_000;
const INSIDERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
// Common OSI-approved licenses, not the full list.
const OSI = new Set(['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'MPL-2.0', '0BSD',
  'GPL-2.0', 'GPL-3.0', 'LGPL-2.1', 'LGPL-3.0', 'AGPL-3.0', 'EPL-2.0', 'BSL-1.0', 'Unlicense', 'Zlib', 'MIT-0']);

export const isOsi = (id) => OSI.has(id);
export const isoDay = (date) => date.toISOString().slice(0, 10);

export function addYears(date, years) {
  const d = new Date(date);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

// GitHub hides private team membership, so maintainers can look like outsiders.
// Anyone with this many of the sampled PRs is treated as a regular instead.
const REGULAR_PRS = 5;

/** Summarise how a project treats pull requests from people outside the team. */
export function outsideStats(pulls, now = Date.now()) {
  const perAuthor = new Map();
  for (const p of pulls) perAuthor.set(p.user?.login, (perAuthor.get(p.user?.login) ?? 0) + 1);
  const outside = pulls.filter((p) => !INSIDERS.has(p.author_association)
    && perAuthor.get(p.user?.login) < REGULAR_PRS
    && p.user?.type !== 'Bot' && now - Date.parse(p.closed_at) < 90 * DAY);
  const merged = outside.filter((p) => p.merged_at);
  const days = merged.map((p) => (Date.parse(p.merged_at) - Date.parse(p.created_at)) / DAY)
    .sort((a, b) => a - b);
  return {
    closed: outside.length,
    merged: merged.length,
    people: new Set(merged.map((p) => p.user.login)).size,
    rate: outside.length ? merged.length / outside.length : 0,
    medianDays: days.length ? days[Math.floor(days.length / 2)] : null,
  };
}

/** Higher is better: many different outsiders merged, high acceptance, quick turnaround. */
export function score({ people, rate, medianDays }) {
  if (!people) return 0;
  return Math.round(rate * 50 + Math.min(people, 10) * 3 + 20 / (1 + medianDays / 7));
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const positional = [];
  const options = { label: 'good first issue', stars: '50', limit: '10' };
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) { positional.push(rest[i]); continue; }
    const key = rest[i].slice(2);
    if (!(key in options)) throw new Error(`Unknown option --${key}`);
    if (rest[i + 1] === undefined) throw new Error(`--${key} needs a value`);
    options[key] = rest[++i];
  }
  for (const key of ['stars', 'limit']) {
    if (!/^\d+$/.test(options[key])) throw new Error(`--${key} must be a whole number`);
    options[key] = Number(options[key]);
  }
  return { command, positional, options };
}

async function gh(path) {
  const headers = { 'User-Agent': 'first-merge', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(API + path, { headers });
  if (res.ok) return res.json();
  if (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = new Date(Number(res.headers.get('x-ratelimit-reset')) * 1000);
    throw new Error(`GitHub rate limit reached. Try again after ${reset.toLocaleTimeString()}.`);
  }
  if (res.status === 404) throw new Error(`Not found on GitHub: ${path}`);
  const body = await res.json().catch(() => ({}));
  throw new Error(`GitHub returned ${res.status}: ${body.message ?? path}`);
}

const search = (q, extra = '') => gh(`/search/issues?q=${encodeURIComponent(q)}${extra}`);

async function find(language, { label, stars, limit }) {
  const since = isoDay(new Date(Date.now() - 30 * DAY));
  const q = `is:issue is:open is:public archived:false no:assignee -linked:pr `
    + `label:"${label}" language:"${language}" updated:>=${since}`;
  const { items } = await search(q, '&sort=updated&per_page=100');

  const byRepo = new Map();
  for (const issue of items) {
    const name = issue.repository_url.split('/repos/')[1];
    byRepo.set(name, [...(byRepo.get(name) ?? []), issue]);
  }
  // Two requests per project; stay under the 60 per hour anonymous limit.
  const names = [...byRepo.keys()].slice(0, process.env.GITHUB_TOKEN ? 50 : 20);
  console.log(`Checking ${names.length} of ${byRepo.size} projects with matching issues...\n`);

  const results = [];
  for (const name of names) {
    const repo = await gh(`/repos/${name}`);
    if (repo.stargazers_count < stars || !isOsi(repo.license?.spdx_id)) continue;
    const pulls = await gh(`/repos/${name}/pulls?state=closed&sort=updated&direction=desc&per_page=100`);
    const stats = outsideStats(pulls);
    if (stats.merged) results.push({ name, repo, stats, points: score(stats), issues: byRepo.get(name) });
  }
  results.sort((a, b) => b.points - a.points);

  if (!results.length) {
    console.log('No projects passed. Try --stars 10 or --label "help wanted".');
    return;
  }
  for (const { name, repo, stats, points, issues } of results.slice(0, limit)) {
    console.log(`${name}  score ${points}  ${repo.stargazers_count} stars  ${repo.license.spdx_id}`);
    console.log(`  Outside PRs: ${stats.merged} of ${stats.closed} recently closed were merged, from ${stats.people} people, median ${stats.medianDays.toFixed(1)} days`);
    for (const issue of issues.slice(0, 3)) console.log(`  - ${issue.title}\n    ${issue.html_url}`);
    console.log();
  }
  console.log('Before you start: read CONTRIBUTING.md, check nobody has claimed the issue, and comment on it.');
}

async function status(login) {
  const now = new Date();
  const user = await gh(`/users/${login}`);
  const repos = await gh(`/users/${login}/repos?per_page=100&type=owner`);
  const year = isoDay(addYears(now, -1));
  const recent = isoDay(new Date(now - 90 * DAY));
  const merged = await search(`is:pr is:merged is:public author:${login} -user:${login} merged:>=${year}`, '&per_page=1');
  const opened = await search(`is:pr is:public author:${login} created:>=${recent}`, '&per_page=1');

  const eligible = addYears(user.created_at, 2);
  const licensed = repos.filter((r) => !r.fork && isOsi(r.license?.spdx_id));
  const pushed = repos.some((r) => !r.fork && now - Date.parse(r.pushed_at) < 90 * DAY);
  const row = (ok, text) => console.log(`${ok ? '[x]' : '[ ]'} ${text}`);

  console.log(`Claude for Open Source progress for ${user.login}\n`);
  row(now >= eligible, `Account is 2 years old (${isoDay(eligible)})`);
  row(opened.total_count > 0 || pushed, 'Public PR or push to your own project in the last 90 days');
  row(licensed.length > 0, `Own project with a common OSI license (${licensed.length} found)`);
  row(merged.total_count >= 100, `Merged PRs in other people's repos, last 12 months: ${merged.total_count} / 100`);
  console.log('\nThis is a guide, not a decision. It does not check the other qualifying routes,');
  console.log('age, country or PR quality. Terms: https://www.anthropic.com/claude-for-oss-terms');
}

const HELP = `first-merge: find issues in projects that merge outside contributions

  node first-merge.mjs find <language> [--label "help wanted"] [--stars 50] [--limit 10]
  node first-merge.mjs status <github-username>

Set GITHUB_TOKEN (optional) for a higher GitHub rate limit.`;

async function main() {
  const { command, positional, options } = parseArgs(process.argv.slice(2));
  if (command === 'find' && positional[0]) return find(positional[0], options);
  if (command === 'status' && positional[0]) return status(positional[0]);
  console.log(HELP);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => { console.error(`Error: ${err.message}`); process.exitCode = 1; });
}
