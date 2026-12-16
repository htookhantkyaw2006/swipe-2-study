import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuestImportController, guestImportRouteAllowed } from '../src/lib/guestImportController.js';

const A = { id: '11111111-1111-4111-8111-111111111111', generation: 1 };
const B = { id: '22222222-2222-4222-8222-222222222222', generation: 2 };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const offer = (ownerId, extra = {}) => Object.freeze({ ownerId, status: 'available', persistence: 'device-only', summary: [], ...extra });
const nothing = ownerId => ({ ownerId, status: 'nothing-to-import', persistence: 'device-only' });
function fixture() {
  let inspect = async () => offer(A.id);
  let choose = async (_, choice) => ({ status: 'saved', choice, persistence: 'device-only' });
  const calls = { inspect: 0, choices: [] };
  const controller = createGuestImportController({
    inspect: () => { calls.inspect++; return inspect(); },
    choose: (...args) => { calls.choices.push(args); return choose(...args); },
  });
  controller.setAccount(A);
  return { controller, calls, inspect: fn => { inspect = fn; }, choose: fn => { choose = fn; } };
}

test('guest learning is merged on sign-in without asking, once per account', async () => {
  const f = fixture();
  const original = offer(A.id);
  f.inspect(async () => original);
  await f.controller.run();
  assert.equal(f.calls.choices.length, 1);
  assert.equal(f.calls.choices[0][0], original, 'the opaque offer is passed back unchanged');
  assert.equal(f.calls.choices[0][1], 'merge');
  assert.equal(f.controller.getState().learningVersion, 1, 'learning views refresh after the merge');
  assert.equal(f.controller.getState().busy, false);
  await f.controller.run();
  assert.equal(f.calls.inspect, 1, 'one check per sign-in');
  f.controller.setAccount(B);
  f.inspect(async () => offer(B.id));
  await f.controller.run();
  assert.equal(f.calls.inspect, 2, 'a new account is checked');
});

test('nothing new on this device leaves the account and its views untouched', async () => {
  const f = fixture();
  f.inspect(async () => nothing(A.id));
  await f.controller.run();
  assert.equal(f.calls.choices.length, 0);
  assert.equal(f.controller.getState().learningVersion, 0);
});

test('an unfinished earlier request is completed with the choice it already holds', async () => {
  const f = fixture();
  f.inspect(async () => offer(A.id, { isRetry: true, retryChoice: 'account-only' }));
  await f.controller.run();
  assert.equal(f.calls.choices[0][1], 'account-only');
  assert.equal(f.controller.getState().learningVersion, 0, 'nothing was added, so nothing refreshes');
  const g = fixture();
  g.inspect(async () => offer(A.id, { isRetry: true, retryChoice: 'merge' }));
  await g.controller.run();
  assert.equal(g.calls.choices[0][1], 'merge');
  assert.equal(g.controller.getState().learningVersion, 1);
});

test('a failed check or merge is silent, keeps the account as it is, and retries on the next sign-in', async () => {
  for (const failing of ['inspect', 'choose']) {
    const f = fixture();
    f[failing](async () => { throw new Error('Private upstream response'); });
    await f.controller.run();
    const state = f.controller.getState();
    assert.equal(state.busy, false);
    assert.equal(state.learningVersion, 0);
    assert.deepEqual(Object.keys(state).sort(), ['accountId', 'busy', 'checked', 'generation', 'learningVersion'], 'no error or prompt state exists');
    await f.controller.run();
    assert.equal(f.calls.inspect, 1, 'no retry loop within one sign-in');
    f[failing](failing === 'inspect' ? async () => offer(A.id) : async (_, choice) => ({ status: 'saved', choice, persistence: 'device-only' }));
    f.controller.setAccount(null);
    f.controller.setAccount(A);
    await f.controller.run();
    assert.equal(f.controller.getState().learningVersion, 1, `${failing} succeeds after signing in again`);
  }
});

test('a delayed check cannot merge into another account', async () => {
  const f = fixture();
  const wait = deferred();
  f.inspect(() => wait.promise);
  const action = f.controller.run();
  f.controller.setAccount(B);
  wait.resolve(offer(A.id));
  await action;
  assert.equal(f.calls.choices.length, 0);
  assert.equal(f.controller.getState().accountId, B.id);
});

test('sign-out and account switches discard a delayed merge and its UI refresh', async () => {
  for (const next of [null, B]) {
    const f = fixture();
    const wait = deferred();
    f.choose(() => wait.promise);
    const action = f.controller.run();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.choices.length, 1);
    f.controller.setAccount(next);
    const version = f.controller.getState().learningVersion;
    wait.resolve({ status: 'saved', choice: 'merge', persistence: 'device-only' });
    await action;
    assert.equal(f.controller.getState().learningVersion, version);
    assert.equal(f.controller.getState().busy, false);
  }
});

test('same-account revalidation keeps study state; a finished check is not repeated, an interrupted one is', async () => {
  const f = fixture();
  await f.controller.run();
  const version = f.controller.getState().learningVersion;
  f.controller.setAccount({ ...A, generation: 3 });
  assert.equal(f.controller.getState().learningVersion, version, 'same-account revalidation must not restart a study session');
  await f.controller.run();
  assert.equal(f.calls.inspect, 1);

  const g = fixture();
  const wait = deferred();
  g.inspect(() => wait.promise);
  const old = g.controller.run();
  g.controller.setAccount({ ...A, generation: 2 });
  g.inspect(async () => offer(A.id));
  await g.controller.run();
  wait.resolve(nothing(A.id));
  await old;
  assert.equal(g.calls.inspect, 2);
  assert.equal(g.calls.choices.length, 1);
  assert.equal(g.controller.getState().learningVersion, 1);
});

test('StrictMode cleanup cancels the first check but permits a fresh run', async () => {
  const f = fixture();
  const wait = deferred();
  f.inspect(() => wait.promise);
  const first = f.controller.run();
  f.controller.cancel();
  f.inspect(async () => offer(A.id));
  await f.controller.run();
  wait.resolve(nothing(A.id));
  await first;
  assert.equal(f.calls.inspect, 2);
  assert.equal(f.calls.choices.length, 1);
  assert.equal(f.controller.getState().learningVersion, 1);
});

test('wrong-owner or unknown-persistence offers and unconfirmed saves change nothing', async () => {
  for (const invalid of [offer(B.id), offer(A.id, { persistence: 'cloud' }), offer(A.id, { status: 'unknown' })]) {
    const f = fixture();
    f.inspect(async () => invalid);
    await f.controller.run();
    assert.equal(f.calls.choices.length, 0);
    assert.equal(f.controller.getState().learningVersion, 0);
  }
  for (const invalid of [{}, { status: 'saved', choice: 'merge', persistence: 'cloud' }, { status: 'saved', choice: 'unknown', persistence: 'device-only' }]) {
    const f = fixture();
    f.choose(async () => invalid);
    await f.controller.run();
    assert.equal(f.controller.getState().learningVersion, 0);
  }
});

test('cloud offers are only accepted when cloud import is enabled', async () => {
  const calls = [];
  const controller = createGuestImportController({
    inspect: async () => offer(A.id, { persistence: 'cloud' }),
    choose: async (_, choice) => { calls.push(choice); return { status: 'saved', choice, persistence: 'cloud' }; },
  }, { allowCloud: true });
  controller.setAccount(A);
  await controller.run();
  assert.deepEqual(calls, ['merge']);
  assert.equal(controller.getState().learningVersion, 1);
});

test('lost-response reconciliation still refreshes learning views', async () => {
  const f = fixture();
  f.choose(async () => ({ status: 'already-decided', choice: 'merge', persistence: 'device-only' }));
  await f.controller.run();
  assert.equal(f.controller.getState().learningVersion, 1);
});

test('subscriber failures cannot undo a confirmed merge', async () => {
  const f = fixture();
  const unsubscribe = f.controller.subscribe(() => { throw new Error('Rendering failure'); });
  await f.controller.run();
  assert.equal(f.controller.getState().learningVersion, 1);
  assert.equal(f.controller.getState().busy, false);
  unsubscribe();
});

test('auth callbacks, recovery, editing and study sessions wait before the import runs', () => {
  for (const path of ['/login', '/signup', '/forgot-password', '/reset-password', '/verify-email', '/auth/callback', '/profile/edit', '/learn/session', '/flashcards/session', '/saved/session', '/learn/review/session']) assert.equal(guestImportRouteAllowed(path), false, path);
  for (const path of ['/', '/profile', '/saved', '/learn', '/learn/review', '/dictionary', '/settings', '/library']) assert.equal(guestImportRouteAllowed(path), true, path);
});
