const test = require('node:test');
const assert = require('node:assert/strict');
const halt = import('../chrome-extension/halt.mjs');
const never = () => new Promise(() => {});

test('Stop rejects the call a step is waiting on, at once, and every one after it', async () => {
  const {createHalts, isStopped} = await halt;
  const locks = new Set(['job']), halts = createHalts(id => locks.has(id));
  const other = halts.guard(8, async () => 'other job');
  const fill = halts.guard(7, never), nap = halts.guard('job', never);
  halts.start('job');halts.cover('job', 7, null, undefined);
  await assert.rejects(fill, isStopped);
  await assert.rejects(nap, isStopped);
  let reached = false;
  await assert.rejects(halts.guard(7, async () => {reached = true;}), isStopped);
  assert.equal(reached, false, 'nothing more reaches the page');
  assert.equal(await other, 'other job', 'other jobs go on');
});
test('a job is halted until its step lets go and the stop is written, in either order', async () => {
  const {createHalts} = await halt;
  for (const order of ['step first', 'stop first']) {
    const locks = new Set(['job']), halts = createHalts(id => locks.has(id));
    halts.start('job');halts.cover('job', 7);
    const release = () => {locks.delete('job');halts.released('job');}, finish = () => halts.finish('job');
    const [first, last] = order === 'step first' ? [release, finish] : [finish, release];
    first();assert.equal(halts.has('job'), true, order);
    last();assert.equal(halts.has('job'), false, order);
    assert.equal(await halts.guard(7, async () => 'again'), 'again', 'it can be started again');
  }
});
test('a retry left behind by a stop does nothing, even after the stop has ended', async () => {
  const {createHalts, isStopped} = await halt;
  const halts = createHalts(() => false);
  const before = halts.since(7);before();
  halts.start('job');halts.cover('job', 7);halts.finish('job');
  assert.equal(halts.has('job'), false);
  assert.throws(before, isStopped);
  halts.since(7)();
});
test("a stopped job's last step cannot set it running again", async () => {
  const {withoutRunState} = await halt;
  assert.deepEqual(withoutRunState({autopilot:{active:true}, fullAuto:{active:true}, submitWatch:{}, flow:{}, responseMonitor:{status:'waiting'}, fields:[1], jobTabId:7}), {fields:[1], jobTabId:7});
});
