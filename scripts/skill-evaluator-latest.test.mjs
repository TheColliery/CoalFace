// pickLatest (45c2 wave 2): the newest upstream release --plan-latest may take. Pure over the list it is handed; no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLatest } from './skill-evaluator-pin.mjs';

const rel = (tag, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, published_at: '2026-11-01T00:00:00Z', ...extra });

test('an empty release list picks nothing', () => {
  assert.equal(pickLatest([], '1.2.1'), null);
});

test('only releases older than the current pin pick nothing', () => {
  assert.equal(pickLatest([rel('v1.2.0'), rel('v1.1.0'), rel('v1.2.1')], '1.2.1'), null);
});

test('a draft newer than the pin is ignored, and the older ones beside it still count', () => {
  const r = pickLatest([rel('v1.3.0', { draft: true }), rel('v1.2.2')], '1.2.1');
  assert.equal(r.version, '1.2.2');
});

test('a prerelease newer than the pin is ignored', () => {
  assert.equal(pickLatest([rel('v1.3.0', { prerelease: true })], '1.2.1'), null);
});

test('a release whose draft flag is not literally false is ignored', () => {
  assert.equal(pickLatest([rel('v1.3.0', { draft: 'false' })], '1.2.1'), null);
});

test('a newer release of another MAJOR is not picked (the MAJOR waits for a person)', () => {
  assert.equal(pickLatest([rel('v2.0.0'), rel('v1.2.2')], '1.2.1').version, '1.2.2');
  assert.equal(pickLatest([rel('v2.0.0')], '1.2.1'), null);
});

test('a tag that is not X.Y.Z is ignored', () => {
  assert.equal(pickLatest([rel('v1.x'), rel('nightly')], '1.2.1'), null);
});

// 47c second half, item 3: a release still inside the cooldown is not picked; the next valid one is.
const DAY = 86400000;
const NOW = Date.parse('2026-12-10T00:00:00Z');
const aged = (tag, days) => rel(tag, { published_at: new Date(NOW - days * DAY).toISOString() });

test('a newest release still inside its cooldown is skipped for an older one past it', () => {
  const r = pickLatest([aged('v1.5.0', 2), aged('v1.4.1', 30)], '1.4.0', { now: NOW, cooldownDays: 7 });
  assert.equal(r.version, '1.4.1');
});

test('when the only newer release is inside its cooldown, nothing is picked', () => {
  assert.equal(pickLatest([aged('v1.5.0', 2)], '1.4.0', { now: NOW, cooldownDays: 7 }), null);
});

test('a release with an unreadable publish time is held back under a cooldown, never picked', () => {
  assert.equal(pickLatest([rel('v1.5.0', { published_at: 'not a date' })], '1.4.0', { now: NOW, cooldownDays: 7 }), null);
});

test('without a cooldown the newest is picked as before', () => {
  assert.equal(pickLatest([aged('v1.5.0', 2)], '1.4.0').version, '1.5.0');
});

test('the right pick among several is the newest by numbers, never by text', () => {
  const r = pickLatest([rel('v1.9.0'), rel('v1.10.0'), rel('v1.4.0'), rel('v1.10.0', { draft: true })], '1.2.1');
  assert.equal(r.version, '1.10.0');
  assert.equal(r.release.tag_name, 'v1.10.0');
  assert.equal(r.release.draft, false);
});
