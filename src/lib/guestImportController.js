import { isCloudImportStagingEnabled } from './cloudImportGate.js';
import { trackEvent } from './analytics.js';

const initial = () => ({ accountId: null, generation: null, checked: false, busy: false, learningVersion: 0 });

export function guestImportRouteAllowed(pathname) {
  return !/^\/(?:login|signup|forgot-password|reset-password|verify-email|auth)(?:\/|$)/.test(pathname)
    && !pathname.endsWith('/session') && pathname !== '/profile/edit';
}

/**
 * Adds guest learning to the signed-in account without asking.
 *
 * Once per account sign-in it checks this device for guest learning and merges
 * whatever is new into the account; where a word is in both, the account's own
 * record is kept. Nothing is shown. If the check or the merge fails, the account
 * simply carries on as it is: guest records stay on this device and the next
 * sign-in or reload tries again. Both services make a repeat safe.
 */
export function createGuestImportController(service, { allowCloud = isCloudImportStagingEnabled() } = {}) {
  let state = Object.freeze(initial());
  let operation = 0;
  const listeners = new Set();
  function publish(patch) {
    state = Object.freeze({ ...state, ...patch });
    for (const listener of listeners) {
      try { listener(); } catch { /* Rendering must not turn a saved import into a failed one. */ }
    }
  }
  const current = (token, accountId, generation) => operation === token
    && state.accountId === accountId && state.generation === generation;
  const knownPersistence = value => value === 'device-only' || (allowCloud && value === 'cloud');

  function setAccount(account) {
    const accountId = account?.id ?? null;
    const generation = account?.generation ?? null;
    if (accountId === state.accountId && generation === state.generation) return;
    operation++;
    const sameUser = accountId !== null && accountId === state.accountId;
    publish({ ...initial(), accountId, generation,
      // A token refresh of the same user does not re-run a finished check, but
      // one it interrupted runs again for the new session.
      checked: sameUser && state.checked && !state.busy,
      // Auth already remounts on a real owner change. A token/session refresh
      // must never remount an active study session and reset its deck progress.
      learningVersion: state.learningVersion,
    });
  }

  async function run() {
    if (!state.accountId || state.busy || state.checked) return;
    const { accountId, generation } = state;
    const token = ++operation;
    publish({ busy: true, checked: true });
    try {
      const offer = await service.inspect();
      if (!current(token, accountId, generation)) return;
      if (offer?.ownerId !== accountId || !knownPersistence(offer?.persistence)
        || !['available', 'nothing-to-import'].includes(offer.status)) throw new Error('Unexpected guest import offer.');
      if (offer.status !== 'available') { publish({ busy: false }); return; }
      // An unfinished earlier request can only be completed with the choice it holds.
      const choice = offer.isRetry && offer.retryChoice ? offer.retryChoice : 'merge';
      const result = await service.choose(offer, choice);
      if (!current(token, accountId, generation)) return;
      if (!['saved', 'already-decided'].includes(result?.status) || !knownPersistence(result?.persistence)
        || !['merge', 'account-only'].includes(result.choice)) throw new Error('Guest import save was not confirmed.');
      trackEvent('import:guest_completed', {
        choice: result.choice,
        recordCount: Math.min(result.addedRecords ?? 0, 10000),
      });
      publish({ busy: false, learningVersion: state.learningVersion + (result.choice === 'merge' ? 1 : 0) });
    } catch {
      if (!current(token, accountId, generation)) return;
      publish({ busy: false });
    }
  }

  function cancel() {
    operation++;
    // React StrictMode can clean up and mount the same controller again. An
    // interrupted check must remain eligible for a fresh run.
    publish({ busy: false, checked: state.busy ? false : state.checked });
  }

  return Object.freeze({
    getState: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    setAccount, run, cancel,
  });
}
