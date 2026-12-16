import test from 'node:test';
import assert from 'node:assert/strict';

import { createStorageOwner } from '../src/lib/storageOwner.js';
import { createLocalDatabase } from '../src/lib/localDatabase.js';
import { readSyncState, recordKey } from '../src/lib/cloudSyncState.js';
import { createOnlineSyncService } from '../src/lib/onlineSyncService.js';
import { resetVocabularyProgress, resetLevelProgress } from '../src/lib/vocabularyProgress.js';

const OWNER = '11111111-1111-4111-8111-111111111111';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    _map: map,
  };
}

function learnedWord(character, pronunciation, level = 'HSK1') {
  const stamp = '2026-12-13T00:00:00.000Z';
  return {
    id: `pw_${character}`,
    character,
    pronunciation,
    level,
    seen: 1,
    last_action: 'swipe_right',
    status: 'known',
    last_reviewed_at: stamp,
    created_at: stamp,
    updated_at: stamp,
  };
}

function setup({ owner = OWNER, language = 'zh' } = {}) {
  const storage = createMemoryStorage();
  const storageOwner = createStorageOwner({ storage: () => storage, cloudTracking: true });
  storageOwner.setOwner(owner);
  const db = createLocalDatabase({
    getScope: () => storageOwner.scope(),
    getLanguage: () => language,
  });
  return { storage, storageOwner, db };
}

// ---------------------------------------------------------------------------
// The Known card's reset clears the ticks on the device AND in the account.
// Emptying the table is the whole mechanism: setTable diffs the rows it
// replaces and flags each removed word as deleted in the same write.
// ---------------------------------------------------------------------------
test('Known reset flags every cleared word as a cloud deletion', () => {
  const { storage, storageOwner, db } = setup();

  db.set('learned_words', [learnedWord('爱', 'ài'), learnedWord('八', 'bā')]);
  assert.equal(db.get('learned_words').length, 2);

  resetVocabularyProgress(db, 'zh');

  assert.deepEqual(db.get('learned_words'), [], 'the table is emptied on the device');

  const { state, error } = readSyncState(storage, storageOwner.getOwner());
  assert.equal(error, null);
  for (const [character, reading] of [['爱', 'ài'], ['八', 'bā']]) {
    const key = recordKey('zh', 'learned_words', character, reading);
    assert.equal(state.records[key]?.status, 'deleted', `${character} is queued for deletion`);
  }
});

test('Known reset sends a delete mutation per word on the next sync pass', async () => {
  const { storageOwner, db } = setup();

  db.set('learned_words', [learnedWord('爱', 'ài'), learnedWord('八', 'bā')]);
  resetVocabularyProgress(db, 'zh');

  const calls = [];
  const client = {
    rpc: async (fn, params) => {
      calls.push({ fn, params });
      if (fn === 's2s_apply_mutations') {
        return {
          data: {
            status: 'committed',
            user_id: OWNER,
            request_id: params.p_request_id,
            reset_version: '0',
            acknowledged: params.p_mutations.map((m, i) => ({
              client_id: m.client_id,
              item_key: `key${i}`,
              status: 'deleted',
              revision: '1',
            })),
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  const sync = createOnlineSyncService({ storageOwner, getClient: () => client });
  const result = await sync.performSync({ accountId: OWNER, isCurrent: () => true });

  const applied = calls.find(c => c.fn === 's2s_apply_mutations');
  assert.ok(applied, 'the reset reaches the server');

  const deletes = applied.params.p_mutations.filter(m => m.op === 'delete' && m.kind === 'learned_words');
  assert.equal(deletes.length, 2, 'one delete per cleared word');
  assert.deepEqual(
    deletes.map(m => m.written_form).sort(),
    ['八', '爱'].sort(),
    'both words are named in the deletions'
  );
  assert.notEqual(result.status, 'failed');
});

test('Known reset leaves the other courses alone', () => {
  const { db } = setup();

  db.setFor('zh', 'learned_words', [learnedWord('爱', 'ài')]);
  db.setFor('ja', 'learned_words', [learnedWord('犬', 'いぬ')]);

  resetVocabularyProgress(db, 'zh');

  assert.deepEqual(db.getFor('zh', 'learned_words'), [], 'Chinese is cleared');
  assert.equal(db.getFor('ja', 'learned_words').length, 1, 'Japanese is untouched');
});

test('Known reset leaves saved words and the review queue alone', () => {
  const { db } = setup();

  db.set('learned_words', [learnedWord('爱', 'ài')]);
  db.set('saved_words', [{ id: 's1', character: '爱', pronunciation: 'ài' }]);
  db.set('review_cards', [{ id: 'r1', character: '爱', pronunciation: 'ài' }]);

  resetVocabularyProgress(db, 'zh');

  assert.deepEqual(db.get('learned_words'), []);
  assert.equal(db.get('saved_words').length, 1, 'saved words survive');
  assert.equal(db.get('review_cards').length, 1, 'the review queue survives');
});

test('A guest reset stays on the device, with no cloud state written', () => {
  const { storage, db } = setup({ owner: null });

  db.set('learned_words', [learnedWord('爱', 'ài')]);
  resetVocabularyProgress(db, 'zh');

  assert.deepEqual(db.get('learned_words'), []);
  const cloudKeys = [...storage._map.keys()].filter(k => k.includes('cloud_sync_state'));
  assert.deepEqual(cloudKeys, [], 'a guest reset writes no sync state');
});

// ---------------------------------------------------------------------------
// The Known card resets one level at a time: resetting HSK 2 leaves HSK 1 and
// HSK 3 as they were.
// ---------------------------------------------------------------------------
test('Level reset clears only the open HSK level', () => {
  const { db } = setup();

  db.setFor('zh', 'learned_words', [
    learnedWord('爱', 'ài', 'HSK1'),
    learnedWord('吧', 'ba', 'HSK2'),
    learnedWord('白', 'bái', 'HSK2'),
    learnedWord('阿姨', 'āyí', 'HSK3'),
  ]);

  const removed = resetLevelProgress(db, {
    language: 'zh',
    levelId: 'HSK2',
    items: [
      { id: 'zh-hsk2-ba', written_form: '吧', reading: 'ba' },
      { id: 'zh-hsk2-bai', written_form: '白', reading: 'bái' },
    ],
  });

  assert.equal(removed, 2);
  assert.deepEqual(
    db.getFor('zh', 'learned_words').map(w => w.character).sort(),
    ['爱', '阿姨'].sort(),
    'HSK 1 and HSK 3 keep their known words'
  );
});

test('Level reset also finds a word of the level recorded without its level', () => {
  const { db } = setup();

  db.setFor('zh', 'learned_words', [
    { ...learnedWord('吧', 'ba', 'HSK2'), level: 'unknown' },
    learnedWord('爱', 'ài', 'HSK1'),
  ]);

  resetLevelProgress(db, {
    language: 'zh',
    levelId: 'HSK2',
    items: [{ id: 'zh-hsk2-ba', written_form: '吧', reading: 'ba' }],
  });

  assert.deepEqual(db.getFor('zh', 'learned_words').map(w => w.character), ['爱']);
});

test('Level reset queues cloud deletions only for that level', () => {
  const { storage, storageOwner, db } = setup();

  db.set('learned_words', [learnedWord('爱', 'ài', 'HSK1'), learnedWord('吧', 'ba', 'HSK2')]);
  resetLevelProgress(db, { language: 'zh', levelId: 'HSK2', items: [] });

  const { state } = readSyncState(storage, storageOwner.getOwner());
  assert.equal(state.records[recordKey('zh', 'learned_words', '吧', 'ba')]?.status, 'deleted');
  assert.notEqual(state.records[recordKey('zh', 'learned_words', '爱', 'ài')]?.status, 'deleted');
});

test('Level reset with nothing in the level changes nothing', () => {
  const { db } = setup();

  db.set('learned_words', [learnedWord('爱', 'ài', 'HSK1')]);
  const removed = resetLevelProgress(db, { language: 'zh', levelId: 'HSK4', items: [] });

  assert.equal(removed, 0);
  assert.equal(db.get('learned_words').length, 1);
});
