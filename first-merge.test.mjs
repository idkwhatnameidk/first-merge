import test from 'node:test';
import assert from 'node:assert/strict';
import { addYears, isoDay, isOsi, outsideStats, parseArgs, score } from './first-merge.mjs';

const now = Date.parse('2026-06-30T00:00:00Z');
const pr = (over = {}) => ({
  author_association: 'CONTRIBUTOR', user: { type: 'User' },
  created_at: '2026-06-01T00:00:00Z', closed_at: '2026-06-03T00:00:00Z',
  merged_at: '2026-06-03T00:00:00Z', ...over,
});

test('counts only recent PRs from human outsiders', () => {
  const stats = outsideStats([
    pr(), pr({ merged_at: null }), pr({ author_association: 'MEMBER' }),
    pr({ user: { type: 'Bot' } }), pr({ closed_at: '2025-01-01T00:00:00Z' }),
  ], now);
  assert.deepEqual(stats, { closed: 2, merged: 1, rate: 0.5, medianDays: 2 });
});

test('handles projects with no outside PRs', () => {
  assert.equal(score(outsideStats([], now)), 0);
});

test('faster projects score higher', () => {
  const base = { merged: 5, rate: 0.8 };
  assert.ok(score({ ...base, medianDays: 1 }) > score({ ...base, medianDays: 30 }));
});

test('works out the two-year date', () => {
  assert.equal(isoDay(addYears('2025-02-15T11:19:04Z', 2)), '2027-02-15');
});

test('recognises licenses', () => {
  assert.equal(isOsi('MIT'), true);
  assert.equal(isOsi('NOASSERTION'), false);
  assert.equal(isOsi(undefined), false);
});

test('parses options and rejects bad ones', () => {
  const args = parseArgs(['find', 'python', '--stars', '10']);
  assert.equal(args.positional[0], 'python');
  assert.equal(args.options.stars, 10);
  assert.throws(() => parseArgs(['find', 'python', '--stars', 'lots']));
  assert.throws(() => parseArgs(['find', 'python', '--nope', '1']));
});
