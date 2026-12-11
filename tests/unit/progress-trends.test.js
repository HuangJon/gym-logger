import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findExercise } from '../../js/core/exercises.js';
import { lastPerformance, computeTarget, targetReason, repZone, setBadge, exerciseVerdict, stepWeight, stepReps, stepTarget } from '../../js/core/progress.js';
import { liftSeries, isWeighted, inRange, groupingFor, groupPoints, changeOverWindows, weeklyCounts, summaryStats } from '../../js/core/trends.js';
import { session, done, partial, skipped, unrecorded } from '../helpers.js';

const incline1 = findExercise('s1-incline'), incline3 = findExercise('s3-incline');
const deadlift = findExercise('s1-deadlift'), pulldown = findExercise('s2-pulldown');
const abwheel = findExercise('s3-abwheel'), bss = findExercise('s3-bss');

// ── last time / planned weight ──
test('lastPerformance: matches the same lift across sessions by name', () => {
  const log = [session('2026-10-10', 1, { 's1-incline': done(50, 10) }), session('2026-10-14', 3, { 's3-incline': unrecorded() })];
  const last = lastPerformance(log, incline3, '2026-10-21');
  assert.equal(last.weight, 50);
  assert.equal(last.reps, 10);
  assert.equal(last.session, 1);
});

test('lastPerformance: walks back past skipped/unrecorded, respects the date cutoff', () => {
  const log = [
    session('2026-10-01', 1, { 's1-deadlift': done(180, 6) }),
    session('2026-10-08', 1, { 's1-deadlift': skipped() }),
    session('2026-10-15', 1, { 's1-deadlift': partial(185, 4) }),
  ];
  assert.equal(lastPerformance(log, deadlift, '2026-10-21').weight, 185);
  assert.equal(lastPerformance(log, deadlift, '2026-10-14').weight, 180);
  assert.equal(lastPerformance(log, deadlift, '2026-09-30'), null);
  assert.equal(lastPerformance([], deadlift), null);
});

// ── targets (double progression) ──
const last = (weight, reps, status = 'complete', target) => ({ status, weight, unit: 'lbs', sets: reps.map(r => ({ weight, reps: r })), reps: Math.min(...reps), ...(target ? { target } : {}) });

test('computeTarget: first time uses the default weight and the bottom of the range', () => {
  assert.deepEqual(computeTarget(incline1, null), { weight: 50, reps: 6, sets: 3, reason: 'first' });
  assert.deepEqual(computeTarget(pulldown, null), { weight: 50, reps: 8, sets: 2, reason: 'first' });   // estimated starting weight (a cable plate, lbs)
  assert.deepEqual(computeTarget(abwheel, null), { weight: null, reps: 8, sets: 2, reason: 'first' });
});

test('computeTarget: hit the target → one more rep, same weight', () => {
  assert.deepEqual(computeTarget(incline1, last(50, [8, 8, 8])), { weight: 50, reps: 9, sets: 3, reason: 'more' });
  assert.deepEqual(computeTarget(incline1, last(50, [9, 8, 8])), { weight: 50, reps: 9, sets: 3, reason: 'more' });   // goes by the lowest set
});

test('computeTarget: every set at the top of the range → add the increment, back to the bottom', () => {
  assert.deepEqual(computeTarget(incline1, last(50, [10, 10, 10])), { weight: 55, reps: 6, sets: 3, reason: 'bump' });   // incline (6–10) +5
  assert.deepEqual(computeTarget(incline1, last(50, [12, 12, 12])), { weight: 55, reps: 6, sets: 3, reason: 'bump' });   // past the old 12 top too
  assert.deepEqual(computeTarget(deadlift, last(185, [8, 8, 8])), { weight: 190, reps: 5, sets: 3, reason: 'bump' });
  assert.equal(computeTarget(incline1, last(50, [10, 10, 9])).reason, 'more');   // one set short of the top → no bump
});

test('computeTarget: a partial repeats the same target — no increase', () => {
  const t = { weight: 50, reps: 9, sets: 2 };
  assert.deepEqual(computeTarget(incline1, last(50, [9, 6], 'partial', t)), { weight: 50, reps: 9, sets: 3, reason: 'repeat' });
  assert.deepEqual(computeTarget(incline1, last(50, [6], 'partial', { weight: 50, reps: 6, sets: 2 })), { weight: 50, reps: 6, sets: 3, reason: 'repeat' });   // a set short
});

test('computeTarget: went lighter than the target on every set → build on what you did', () => {
  const t = { weight: 50, reps: 6, sets: 2 };
  assert.deepEqual(computeTarget(incline1, last(40, [8, 8], 'partial', t)), { weight: 40, reps: 9, sets: 3, reason: 'more' });
  assert.deepEqual(computeTarget(incline1, last(45, [12, 12], 'partial', t)), { weight: 50, reps: 6, sets: 3, reason: 'bump' });
  assert.deepEqual(computeTarget(incline1, last(40, [8], 'partial', t)), { weight: 40, reps: 9, sets: 3, reason: 'more' });   // fewer sets too
  // one set at the target weight → it was a real attempt at the target → repeat
  const mixed = { status: 'partial', weight: 50, unit: 'lbs', reps: 5, sets: [{ weight: 50, reps: 5 }, { weight: 45, reps: 8 }], target: t };
  assert.equal(computeTarget(incline1, mixed).reason, 'repeat');
  assert.deepEqual(computeTarget(incline1, { status: 'partial', weight: 50, unit: 'lbs' }), { weight: 50, reps: 6, sets: 3, reason: 'repeat' });   // old log, no reps
});

test('computeTarget: always inside the rep range', () => {
  assert.deepEqual(computeTarget(incline1, last(50, [4, 4])), { weight: 50, reps: 6, sets: 3, reason: 'low' });
  assert.equal(computeTarget(abwheel, { status: 'complete', reps: 10 }).reps, 10);   // bodyweight at the top stays at the top
  assert.equal(computeTarget(abwheel, { status: 'complete', reps: 10 }).reason, 'top');
  assert.deepEqual(computeTarget(bss, { status: 'partial', reps: 10, sets: [{ reps: 10 }, { reps: 10 }] }), { weight: 15, reps: 6, sets: 2, reason: 'bodyweight' });   // last time bodyweight → program weight
  for (const ex of [incline1, deadlift, abwheel, bss]) for (const r of [0, 1, 5, 9, 20]) {
    const t = computeTarget(ex, { status: 'complete', weight: 50, reps: r });
    assert.ok(t.reps >= ex.reps[0] && t.reps <= ex.reps[1], `${ex.id} ${r} → ${t.reps}`);
  }
});

test('computeTarget: older logs with one reps value count it for every set', () => {
  assert.deepEqual(computeTarget(incline1, { status: 'complete', weight: 50, unit: 'lbs', reps: 8 }), { weight: 50, reps: 9, sets: 3, reason: 'more' });
});

test('targetReason', () => {
  assert.match(targetReason(incline1, computeTarget(incline1, last(50, [12, 12, 12])), {}, 'lbs'), /\+5 lbs/);
  assert.match(targetReason(incline1, { reason: 'repeat' }, {}, 'lbs'), /not hit last time/);
  assert.match(targetReason(incline1, { reason: 'low' }, {}, 'lbs'), /below range/);
  assert.match(targetReason(incline1, { reason: 'first' }, null, 'lbs'), /first time/);
  assert.equal(targetReason(incline1, null), '');
});

test('stepWeight / stepReps', () => {
  assert.equal(stepWeight(incline1, 50, 1), 55);
  assert.equal(stepWeight(findExercise('s2-ohpress'), 5, -1), 5);         // never below one increment
  assert.equal(stepWeight(findExercise('s2-ohpress'), 0, 1), 5);          // nothing logged → + starts from 0
  assert.equal(stepWeight(findExercise('s2-ohpress'), 32, 1), 37);
  assert.equal(stepWeight(findExercise('s1-lateral'), 0, 1), 3);          // cable stack: first plate
  assert.equal(stepWeight(findExercise('s1-lateral'), 3, 1), 7);
  assert.equal(stepReps(8, 1, [6, 12]), 9);
  assert.equal(stepReps(12, 1, [6, 12]), 13);   // up to 2 past the top
  assert.equal(stepReps(14, 1, [6, 12]), 14);
  assert.equal(stepReps(6, -1, [6, 12]), 5);    // up to 2 below the bottom
  assert.equal(stepReps(4, -1, [6, 12]), 4);
  assert.equal(stepReps(2, -1, [6, 12]), 2);    // a typed number further out isn't pulled back by −
  assert.equal(stepReps(2, 1, [6, 12]), 3);
  assert.equal(stepReps(20, -1, [6, 12]), 19);
  assert.equal(stepReps(20, 1, [6, 12]), 20);
  assert.equal(stepReps(1, -1, [1, 3]), 1);     // never below 1
  assert.equal(stepReps(null, 1, [6, 12]), 7);
});

test('stepTarget keeps the target sensible', () => {
  const t = { weight: 50, reps: 6, sets: 2 };
  assert.deepEqual(stepTarget(incline1, t, 'weight', 1), { weight: 55, reps: 6, sets: 2 });
  assert.deepEqual(stepTarget(incline1, t, 'reps', -1), t);                          // reps stay in the range
  assert.deepEqual(stepTarget(incline1, { ...t, reps: 10 }, 'reps', 1), { ...t, reps: 10 });   // incline tops out at 10
  assert.deepEqual(stepTarget(incline1, t, 'sets', 1), { ...t, sets: 3 });
  assert.deepEqual(stepTarget(incline1, { ...t, sets: 1 }, 'sets', -1), { ...t, sets: 1 });
  assert.deepEqual(stepTarget(pulldown, { weight: null, reps: 8, sets: 2 }, 'weight', 1), { weight: 3, reps: 8, sets: 2 });   // first cable plate
});

test('setBadge: live check on the set you are about to log', () => {
  const t = { weight: 50, reps: 9, sets: 2 };
  assert.match(setBadge({ weight: 50, reps: 9 }, t).label, /on target/);
  assert.match(setBadge({ weight: 50, reps: 7 }, t).label, /below target/);
  assert.match(setBadge({ weight: 45, reps: 9 }, t).label, /lighter/);
  assert.equal(setBadge({ weight: 50, reps: null }, t).label, '');
  assert.equal(setBadge({ weight: 50, reps: 9 }, null).label, '');
});

test('exerciseVerdict: how the exercise would be saved right now', () => {
  const t = { weight: 50, reps: 9, sets: 2 };
  assert.deepEqual(exerciseVerdict([], t), { status: null, label: '' });
  assert.equal(exerciseVerdict([{ weight: 50, reps: 9 }], t).label, '1/2 sets — partial so far');
  assert.equal(exerciseVerdict([{ weight: 50, reps: 9 }, { weight: 50, reps: 9 }], t).status, 'complete');
  assert.equal(exerciseVerdict([{ weight: 50, reps: 9 }, { weight: 50, reps: 8 }], t).label, 'partial — below target');
});

test('repZone', () => {
  assert.equal(repZone(12, [6, 12]), 'top');
  assert.equal(repZone(8, [6, 12]), 'mid');
  assert.equal(repZone(4, [6, 12]), 'low');
  assert.equal(repZone('', [6, 12]), 'none');
});

// ── trends ──
test('liftSeries merges a lift across sessions, includes retired lifts only with data, adds est. 1RM', () => {
  const log = [
    session('2026-10-01', 1, { 's1-incline': done(50, 8) }),
    session('2026-10-03', 3, { 's3-incline': partial(50, 6) }),
    session('2026-10-02', 2, { 's2-dips': done(null, 8) }, { program: 'old' }),
  ];
  const series = liftSeries(log);
  const incline = series.find(s => s.name === 'Incline DB Press');
  assert.deepEqual(incline.points.map(p => p.date), ['2026-10-01', '2026-10-03']);
  assert.deepEqual([...incline.sessions].sort(), [1, 3]);
  assert.equal(incline.points[0].e1rm, 63.5);
  assert.ok(series.find(s => s.name === 'Dips' && s.retired));
  assert.ok(!series.find(s => s.name === 'Rows (elbow to hip)'));
  assert.ok(isWeighted(incline));
  assert.ok(!isWeighted(series.find(s => s.name === 'Dips')));
});

test('inRange / groupingFor', () => {
  const p = d => ({ date: d });
  assert.ok(inRange('1m', '2026-10-21')(p('2026-09-22')));
  assert.ok(!inRange('1m', '2026-10-21')(p('2026-09-21')));
  assert.ok(inRange('all', '2026-10-21')(p('2000-01-01')));
  const custom = { from: '2026-08-01', to: '2026-08-31' };
  assert.ok(inRange('custom', '2026-10-21', custom)(p('2026-08-15')));
  assert.ok(!inRange('custom', '2026-10-21', custom)(p('2026-09-01')));
  assert.equal(groupingFor('custom', custom), '1m');
  assert.equal(groupingFor('custom', { from: '2026-06-01', to: '2026-09-01' }), '3m');
  assert.equal(groupingFor('custom', { from: '2025-06-01', to: '2026-05-01' }), '1y');
  assert.equal(groupingFor('custom', { from: '2024-01-01', to: '2026-05-01' }), 'all');
  assert.equal(groupingFor('3m'), '3m');
});

const pts = (n, startDay = 0, every = 2) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.UTC(2025, 0, 1 + startDay + i * every)).toISOString().slice(0, 10);
  return { date: d, weight: 50 + Math.floor(i / 4) * 2.5, reps: 6 + (i % 4), status: 'complete' };
});

test('groupPoints: few points stay one per day; same-day sessions merge to the best', () => {
  const same = [{ date: '2026-10-21', weight: 50, reps: 6, status: 'complete' }, { date: '2026-10-21', weight: 50, reps: 8, status: 'complete' }];
  const r = groupPoints(same, 'weight', '3m');
  assert.equal(r.points.length, 1);
  assert.equal(r.points[0].reps, 8);
  assert.equal(r.by, null);
  assert.equal(groupPoints(pts(16), 'weight', '1y').by, null);
});

test('groupPoints: crowded ranges group by week / month / quarter', () => {
  assert.equal(groupPoints(pts(40), 'weight', '1m').by, null);   // 1M always per day
  const w = groupPoints(pts(40, 0, 2), 'weight', '3m');
  assert.equal(w.by, 'week');
  assert.ok(w.points.length < 40 && w.points.every(p => p.n >= 1 && p.bucketLabel.startsWith('week of')));
  assert.equal(groupPoints(pts(100, 0, 3), 'weight', '1y').by, 'month');
  assert.equal(groupPoints(pts(200, 0, 5), 'weight', 'all').by, 'quarter');   // ~2.7 years
});

test('groupPoints prefers a full set over a heavier partial', () => {
  const week = [
    { date: '2026-01-05', weight: 55, reps: 3, status: 'partial' },
    { date: '2026-01-06', weight: 50, reps: 10, status: 'complete' },
  ];
  const many = [...week, ...pts(20, 30)];
  const g = groupPoints(many, 'weight', '3m').points.find(p => p.bucketLabel === 'week of Jan 5');
  assert.equal(g.weight, 50);
  assert.equal(g.n, 2);
});

test('changeOverWindows: compares with what it was at each window start, marks short history', () => {
  const points = [
    { date: '2026-04-19', weight: 55, status: 'complete' },
    { date: '2026-09-15', weight: 50, status: 'complete' },
    { date: '2026-10-15', weight: 52.5, status: 'complete' },
  ];
  const c = changeOverWindows(points, true, '2026-10-21');
  assert.equal(c.metric, 'weight');
  assert.equal(c.cells[0].delta, 2.5);           // vs Sep 15 (on/before Sep 21)
  assert.equal(c.cells[0].short, false);
  assert.equal(c.cells[1].delta, -2.5);          // vs Apr 19
  assert.equal(c.cells[2].short, true);          // less than a year of data
  assert.ok(c.anyShort);
  assert.equal(changeOverWindows(points.slice(0, 1), true, '2026-10-21'), null);
});

test('changeOverWindows: bodyweight lifts compare reps', () => {
  const c = changeOverWindows([{ date: '2026-10-01', reps: 8, status: 'complete' }, { date: '2026-10-20', reps: 10, status: 'complete' }], false, '2026-10-21');
  assert.equal(c.metric, 'reps');
  assert.equal(c.cells[0].delta, 2);
});

test('weeklyCounts: last 8 weeks, or anchored on the last session when nothing is recent', () => {
  const log = [session('2026-10-19', 1, {}), session('2026-10-21', 2, {}), session('2026-10-12', 3, {})];
  const recent = weeklyCounts(log, '2026-10-21');
  assert.equal(recent.anchored, false);
  assert.equal(recent.weeks.length, 8);
  assert.deepEqual(recent.weeks.slice(-2).map(w => [w.start, w.count]), [['2026-10-12', 1], ['2026-10-19', 2]]);
  const withClimbs = weeklyCounts(log, '2026-10-21', 8, [{ date: '2026-10-20', intensity: 'hard' }, { date: '2026-10-21', intensity: 'easy' }, { date: '2026-10-13', intensity: 'easy' }]);
  assert.deepEqual(withClimbs.weeks.slice(-2).map(w => [w.climbs, w.hardClimbs]), [[1, 0], [2, 1]]);
  const old = weeklyCounts([session('2026-05-28', 3, {})], '2026-10-21');
  assert.equal(old.anchored, true);
  assert.equal(old.weeks.at(-1).count, 1);
});

test('summaryStats', () => {
  const log = [session('2026-10-20', 1, {}), session('2026-10-01', 2, {}), session('2026-09-01', 3, {})];
  assert.deepEqual(summaryStats(log, '2026-10-21'), { total: 3, perWeek: 0.5, lastDate: '2026-10-20' });
  assert.deepEqual(summaryStats([], '2026-10-21'), { total: 0, perWeek: 0, lastDate: null });
});

test('computeTarget: the program added a set → same weight and reps, the extra set is the step up', () => {
  const lat = findExercise('s2-lateral');   // 3 sets now
  const twoSets = { status: 'complete', date: '2026-11-15', weight: 7, unit: 'lbs', reps: 13, sets: [{ weight: 7, reps: 13 }, { weight: 7, reps: 13 }], target: { weight: 7, reps: 13, sets: 2 } };
  assert.deepEqual(computeTarget(lat, twoSets, { date: '2026-11-17' }), { weight: 7, reps: 13, sets: 3, reason: 'moreSets' });
  const threeSets = { ...twoSets, sets: [...twoSets.sets, { weight: 7, reps: 13 }], target: { weight: 7, reps: 13, sets: 3 } };
  assert.equal(computeTarget(lat, threeSets, { date: '2026-11-17' }).reps, 14, 'then back to one more rep');
  assert.match(targetReason(lat, { weight: 7, reps: 13, sets: 3, reason: 'moreSets' }, twoSets, 'lbs'), /3 sets now/);
});

test('progression skips maintain and deload days; going heavier than the target is not a miss', async () => {
  const { progressionBase } = await import('../../js/core/progress.js');
  const inc = findExercise('s1-incline');
  const rec = (date, extra, entry) => ({ id: date, session: 1, date, ts: 1, ...extra, entries: { 's1-incline': entry } });
  const e = (w, reps, status, target) => ({ status, weight: w, unit: 'lbs', reps: Math.min(...reps), sets: reps.map(r => ({ weight: w, reps: r })), target });
  const log = [
    rec('2026-11-10', {}, e(55, [9, 9, 7], 'partial', { weight: 50, reps: 10, sets: 3 })),   // heavier than the target
    rec('2026-11-13', { maintain: true }, e(55, [7, 7, 7], 'complete', { weight: 55, reps: 7, sets: 3 })),
    rec('2026-11-14', { deload: true }, e(55, [6], 'complete', { weight: 55, reps: 6, sets: 2 })),
  ];
  const base = progressionBase(log, inc, '2026-11-17');
  assert.equal(base.date, '2026-11-10');
  assert.deepEqual(computeTarget(inc, base, { date: '2026-11-17' }), { weight: 55, reps: 8, sets: 3, reason: 'more' });
});

test('carry-over: extra, warm-up and back-off sets never skew the next target', async () => {
  const { summarizeSets, meetsTarget } = await import('../../js/core/records.js');
  const inc = findExercise('s1-incline'), lr = findExercise('s2-legraiser');
  const S = (w, ...reps) => reps.map(r => ({ weight: w, reps: r }));
  const t = { weight: 55, reps: 8, sets: 3 };
  const next = sets => {
    const e = { date: '2026-12-01', unit: 'lbs', sets, ...summarizeSets(sets), target: t, status: meetsTarget(sets, t) ? 'complete' : 'partial' };
    const n = computeTarget(inc, e, { date: '2026-12-03' });
    return `${e.status} → ${n.weight}×${n.reps}`;
  };
  assert.equal(next(S(55, 8, 8, 8)), 'complete → 55×9');
  assert.equal(next(S(55, 8, 8, 8, 6)), 'complete → 55×9', 'a weaker extra set');
  assert.equal(next([...S(55, 8, 8, 8), ...S(60, 5)]), 'complete → 55×9', 'a heavier single at the end');
  assert.equal(next([...S(60, 5), ...S(55, 8, 8, 8)]), 'complete → 55×9', 'a heavier single first');
  assert.equal(next([...S(45, 10), ...S(55, 8, 8, 8)]), 'complete → 55×9', 'a warm-up logged first');
  assert.equal(next([...S(55, 8, 8, 8), ...S(45, 12)]), 'complete → 55×9', 'a back-off set');
  assert.equal(next(S(55, 10, 9, 9)), 'complete → 55×10', 'more reps than asked: build on them');
  assert.equal(next(S(60, 6, 6, 6)), 'partial → 60×7', 'heavier on every set: judged at 60');
  assert.equal(next(S(50, 9, 9, 9)), 'partial → 50×10', 'lighter on every set: build on 50');
  assert.equal(next([...S(55, 8, 8), ...S(50, 8)]), 'partial → 55×8', 'dropped the weight on the last set: repeat');
  assert.equal(next(S(55, 8, 7, 6)), 'partial → 55×8', 'short on reps: repeat');
  assert.equal(next(S(55, 8, 8)), 'partial → 55×8', 'a set short: repeat');
  assert.equal(next(S(55, 10, 10, 10)), 'complete → 60×6', 'top of the range: bump');
  // moving up on your own: 2+ sets heavier than the target, in the rep range → stay there
  assert.equal(next([...S(55, 8, 8, 8), ...S(60, 7, 7)]), 'complete → 60×7', 'two extra sets at 60');
  assert.equal(next([...S(55, 8), ...S(60, 7, 7)]), 'partial → 60×7', 'moved up after set 1');
  assert.equal(next([...S(55, 8, 8, 8), ...S(60, 7)]), 'complete → 55×9', 'one heavier set is just a test');
  assert.equal(next([...S(55, 8), ...S(60, 5, 5)]), 'partial → 55×8', 'heavier but below the range: not ready');
  // bodyweight: a weaker extra set doesn't pull the reps down
  const bt = { weight: null, reps: 9, sets: 2 };
  const sets = [{ reps: 9 }, { reps: 9 }, { reps: 6 }];
  const n = computeTarget(lr, { date: '2026-12-01', sets, reps: 6, target: bt, status: meetsTarget(sets, bt) ? 'complete' : 'partial' }, { date: '2026-12-03' });
  assert.equal(n.reps, 10);
});
