import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { PGlite } from '@electric-sql/pglite';

import { parseCsv } from '../tools/content-csv/parser.mjs';
import {
  mapCsvRowsToItems,
  stageContent,
  publishStagedContent,
} from '../tools/content-csv/contentImportEngine.mjs';
import { fetchPublishedCourseContent } from '../src/lib/publishedContentService.js';

const db = new PGlite();
const alice = '11111111-1111-4111-8111-111111111111';
const bob = '99999999-9999-4999-8999-999999999999';
const query = (sql, params) => db.query(sql, params);

const DATA_DIR = path.resolve(process.cwd(), 'tools/content-csv/data');
const HSK2_CSV_PATH = path.join(DATA_DIR, 'HSK2_Swipe2Study_import.csv');
const HSK2_MAPPING_PATH = path.join(DATA_DIR, 'HSK2_Swipe2Study_mapping.json');
const HSK3_CSV_PATH = path.join(DATA_DIR, 'HSK3_Swipe2Study_import.csv');
const HSK3_MAPPING_PATH = path.join(DATA_DIR, 'HSK3_Swipe2Study_mapping.json');
const HSK4_CSV_PATH = path.join(DATA_DIR, 'HSK4_Swipe2Study_import.csv');
const HSK4_MAPPING_PATH = path.join(DATA_DIR, 'HSK4_Swipe2Study_mapping.json');
const HSK5_CSV_PATH = path.join(DATA_DIR, 'HSK5_Swipe2Study_import.csv');
const HSK5_MAPPING_PATH = path.join(DATA_DIR, 'HSK5_Swipe2Study_mapping.json');
const HSK6_CSV_PATH = path.join(DATA_DIR, 'HSK6_Swipe2Study_import.csv');
const HSK6_MAPPING_PATH = path.join(DATA_DIR, 'HSK6_Swipe2Study_mapping.json');

let tempBackupDir;

async function as(role, userId, action) {
  await db.exec(`begin; set local role ${role};`);
  try {
    if (userId) {
      await query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    }
    return await action();
  } finally {
    await db.exec('rollback;');
  }
}

function createSupabaseDbWrapper(pgliteInstance) {
  return {
    from: (table) => {
      const filters = [];
      let orderCol = null;
      let orderAsc = true;
      let rangeFrom = 0;
      let rangeTo = Infinity;

      const builder = {
        select: () => builder,
        eq: (col, val) => {
          filters.push({ col, op: '=', val });
          return builder;
        },
        order: (col, { ascending = true } = {}) => {
          orderCol = col;
          orderAsc = ascending;
          return builder;
        },
        range: (from, to) => {
          rangeFrom = from;
          rangeTo = to;
          return builder.then();
        },
        maybeSingle: async () => {
          const res = await builder.then();
          if (res.error) return res;
          return { data: res.data?.[0] || null, error: null };
        },
        then: async (resolve) => {
          try {
            const res = await as('anon', null, async () => {
              let sql = `select * from public.${table}`;
              const params = [];
              if (filters.length > 0) {
                const whereClauses = filters.map((f, i) => {
                  params.push(f.val);
                  return `${f.col} ${f.op} $${i + 1}`;
                });
                sql += ` where ${whereClauses.join(' and ')}`;
              }
              if (orderCol) {
                sql += ` order by ${orderCol} ${orderAsc ? 'asc' : 'desc'}`;
              }
              return await pgliteInstance.query(sql, params);
            });

            const rows = res.rows.slice(rangeFrom, rangeTo + 1);
            const result = { data: rows, error: null };
            if (resolve) resolve(result);
            return result;
          } catch (err) {
            const errResult = { data: null, error: { message: err.message } };
            if (resolve) resolve(errResult);
            return errResult;
          }
        },
      };
      return builder;
    },
  };
}

before(async () => {
  tempBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), 's2s-db-backup-'));

  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    grant usage on schema public, auth, storage to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table storage.buckets (
      id text primary key, name text not null, public boolean,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text references storage.buckets(id), name text not null
    );
    alter table storage.objects enable row level security;
    grant select, insert, update, delete on storage.objects to authenticated;
    create function storage.foldername(name text) returns text[] language sql immutable as
      $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1)-1] $$;
  `);

  await query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [alice, { full_name: 'Alice Learner' }]);
  await query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [bob, { full_name: 'Bob Learner' }]);

  // Apply full sequential migration chain in timestamp order
  const migrations = [
    '../supabase/migrations/20261027000100_backend_foundation.sql',
    '../supabase/migrations/20261028000100_guest_import_foundation.sql',
    '../supabase/migrations/20261029000100_account_deletion_foundation.sql',
    '../supabase/migrations/20261029000200_account_deletion_attempt_reservation.sql',
    '../supabase/migrations/20261029000300_online_sync_foundation.sql',
    '../supabase/migrations/20261029000400_learned_words_sync.sql',
    '../supabase/migrations/20261029000500_study_streaks_yangon.sql',
    '../supabase/migrations/20261029000600_sync_progress_hardening.sql',
    '../supabase/migrations/20261030000100_content_publication_foundation.sql',
    '../supabase/migrations/20261030000200_content_publication_hardening.sql',
    '../supabase/migrations/20261030000300_consistent_publication_reads.sql',
    '../supabase/migrations/20261102000200_vocabulary_japanese_fields.sql',
    '../supabase/migrations/20261216000100_add_course_zh_hsk2.sql',
    '../supabase/migrations/20261216000200_add_course_zh_hsk3.sql',
    '../supabase/migrations/20261216000300_add_course_zh_hsk4.sql',
    '../supabase/migrations/20261216000400_add_course_zh_hsk5.sql',
    '../supabase/migrations/20261217000100_add_course_zh_hsk6.sql',
  ];

  for (const m of migrations) {
    const sql = await readFile(new URL(m, import.meta.url), 'utf8');
    await db.exec(sql);
  }
});

after(async () => {
  if (tempBackupDir && fs.existsSync(tempBackupDir)) {
    await rm(tempBackupDir, { recursive: true, force: true });
  }
  await db.close();
});

function loadHsk2Items() {
  const csvRaw = fs.readFileSync(HSK2_CSV_PATH, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(HSK2_MAPPING_PATH, 'utf8'));
  const parsed = parseCsv(csvRaw);
  return { csvRaw, items: mapCsvRowsToItems(parsed.rows, { mapping }) };
}

test('1. Migration: zh-hsk2 exists unpublished and is hidden from learners', async () => {
  const course = await query("select language, level_id, is_published from public.courses where id = 'zh-hsk2'");
  assert.deepEqual(course.rows, [{ language: 'zh', level_id: 'HSK2', is_published: false }]);

  const anonCourses = await as('anon', null, async () => (await query("select id from public.courses where id = 'zh-hsk2'")).rows);
  assert.equal(anonCourses.length, 0, 'Unpublished HSK 2 is not visible to anon');

  const client = await fetchPublishedCourseContent('zh-hsk2', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, false);
  assert.equal(client.items.length, 0);

  await assert.rejects(
    () => query("insert into public.courses (id, language, level_id, title) values ('zh-hsk7', 'zh', 'HSK7', 'Chinese HSK 7')"),
    /courses_supported_scope/,
  );
});

test('2. Real staging & publication: all 200 HSK 2 words and 600 examples', async () => {
  const { csvRaw, items } = loadHsk2Items();
  assert.equal(items.length, 200);
  assert.ok(items.every((i) => i.course_id === 'zh-hsk2' && i.level_id === 'HSK2' && i.language === 'zh'));

  const stageRes = await stageContent({
    db,
    courseId: 'zh-hsk2',
    incomingItems: items,
    rawBuffer: Buffer.from(csvRaw, 'utf8'),
    operator: 'operator-alice',
  });
  assert.equal(stageRes.item_count, 200);

  const pubRes = await publishStagedContent({
    db,
    courseId: 'zh-hsk2',
    stageId: stageRes.stage_id,
    operator: 'operator-alice',
    reason: 'Initial publication of Chinese HSK 2 curriculum',
    backupDir: tempBackupDir,
  });
  assert.equal(pubRes.course_id, 'zh-hsk2');
  assert.equal(pubRes.version, 1);
  assert.equal(pubRes.inserted, 200);
  assert.equal(pubRes.retired, 0);

  const counts = await query(`
    select count(*) as total, sum(jsonb_array_length(examples)) as examples
      from public.vocabulary where course_id = 'zh-hsk2' and is_active = true;
  `);
  assert.equal(Number(counts.rows[0].total), 200);
  assert.equal(Number(counts.rows[0].examples), 600);

  // 花 huā has two meanings and is kept as two cards
  const hua = await query("select id, meaning_english from public.vocabulary where course_id = 'zh-hsk2' and written_form = '花' order by sort_order");
  assert.deepEqual(hua.rows.map((r) => r.meaning_english), ['to spend (money, time)', 'flower']);
  assert.notEqual(hua.rows[0].id, hua.rows[1].id);

  // Learners read it through the app's published content service
  const anonCount = await as('anon', null, async () => (await query("select count(*) as n from public.vocabulary where course_id = 'zh-hsk2'")).rows[0].n);
  assert.equal(Number(anonCount), 200);

  const client = await fetchPublishedCourseContent('zh-hsk2', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, true);
  assert.equal(client.items.length, 200);
  // (the test wrapper applies only the last .order(), so look the card up by character)
  const first = client.items.find((c) => c.character === '啊');
  assert.equal(first.course_id, 'zh-hsk2');
  assert.equal(first.language, 'zh');
  assert.equal(first.level, 'HSK2');
  assert.equal(first.sort_order, 10);
  assert.equal(first.lesson_name, 'HSK 2 Vocabulary');
  assert.equal(first.examples.length, 3);
});

test('3. HSK 1 still stages and publishes after the HSK 2 migration', async () => {
  const csvRaw = fs.readFileSync(path.join(DATA_DIR, 'HSK1_Swipe2Study_import.csv'), 'utf8');
  const mapping = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'HSK1_Swipe2Study_mapping.json'), 'utf8'));
  const items = mapCsvRowsToItems(parseCsv(csvRaw).rows, { mapping });
  const stageRes = await stageContent({ db, courseId: 'zh-hsk1', incomingItems: items, rawBuffer: Buffer.from(csvRaw, 'utf8'), operator: 'operator-alice' });
  const pubRes = await publishStagedContent({ db, courseId: 'zh-hsk1', stageId: stageRes.stage_id, operator: 'operator-alice', reason: 'HSK 1 check', backupDir: tempBackupDir });
  assert.equal(pubRes.inserted, 300);

  const hsk2Count = await query("select count(*) as n from public.vocabulary where course_id = 'zh-hsk2' and is_active = true");
  assert.equal(Number(hsk2Count.rows[0].n), 200, 'Publishing HSK 1 leaves HSK 2 untouched');
});

test('4. Real staging & publication: all 500 HSK 3 words and 1,500 examples', async () => {
  const unpublished = await query("select is_published from public.courses where id = 'zh-hsk3'");
  assert.deepEqual(unpublished.rows, [{ is_published: false }]);

  const csvRaw = fs.readFileSync(HSK3_CSV_PATH, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(HSK3_MAPPING_PATH, 'utf8'));
  const items = mapCsvRowsToItems(parseCsv(csvRaw).rows, { mapping });
  assert.equal(items.length, 500);
  assert.ok(items.every((i) => i.course_id === 'zh-hsk3' && i.level_id === 'HSK3' && i.language === 'zh'));

  const stageRes = await stageContent({ db, courseId: 'zh-hsk3', incomingItems: items, rawBuffer: Buffer.from(csvRaw, 'utf8'), operator: 'operator-alice' });
  assert.equal(stageRes.item_count, 500);
  const pubRes = await publishStagedContent({ db, courseId: 'zh-hsk3', stageId: stageRes.stage_id, operator: 'operator-alice', reason: 'Initial publication of Chinese HSK 3 curriculum', backupDir: tempBackupDir });
  assert.equal(pubRes.version, 1);
  assert.equal(pubRes.inserted, 500);

  const counts = await query("select count(*) as total, sum(jsonb_array_length(examples)) as examples from public.vocabulary where course_id = 'zh-hsk3' and is_active = true");
  assert.equal(Number(counts.rows[0].total), 500);
  assert.equal(Number(counts.rows[0].examples), 1500);

  const client = await fetchPublishedCourseContent('zh-hsk3', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, true);
  assert.equal(client.items.length, 500);
  assert.ok(client.items.every((c) => c.level === 'HSK3' && c.lesson_name === 'HSK 3 Vocabulary'));

  const others = await query("select course_id, count(*) as n from public.vocabulary where is_active group by course_id order by course_id");
  assert.deepEqual(others.rows.map((r) => [r.course_id, Number(r.n)]), [['zh-hsk1', 300], ['zh-hsk2', 200], ['zh-hsk3', 500]]);
});

test('5. Real staging & publication: all 1,000 HSK 4 words and 3,000 examples', async () => {
  const unpublished = await query("select is_published from public.courses where id = 'zh-hsk4'");
  assert.deepEqual(unpublished.rows, [{ is_published: false }]);

  const csvRaw = fs.readFileSync(HSK4_CSV_PATH, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(HSK4_MAPPING_PATH, 'utf8'));
  const items = mapCsvRowsToItems(parseCsv(csvRaw).rows, { mapping });
  assert.equal(items.length, 1000);
  assert.ok(items.every((i) => i.course_id === 'zh-hsk4' && i.level_id === 'HSK4' && i.language === 'zh'));

  const stageRes = await stageContent({ db, courseId: 'zh-hsk4', incomingItems: items, rawBuffer: Buffer.from(csvRaw, 'utf8'), operator: 'operator-alice' });
  assert.equal(stageRes.item_count, 1000);
  const pubRes = await publishStagedContent({ db, courseId: 'zh-hsk4', stageId: stageRes.stage_id, operator: 'operator-alice', reason: 'Initial publication of Chinese HSK 4 curriculum', backupDir: tempBackupDir });
  assert.equal(pubRes.version, 1);
  assert.equal(pubRes.inserted, 1000);

  const counts = await query("select count(*) as total, sum(jsonb_array_length(examples)) as examples from public.vocabulary where course_id = 'zh-hsk4' and is_active = true");
  assert.equal(Number(counts.rows[0].total), 1000);
  assert.equal(Number(counts.rows[0].examples), 3000);

  const client = await fetchPublishedCourseContent('zh-hsk4', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, true);
  assert.equal(client.items.length, 1000);
  assert.ok(client.items.every((c) => c.level === 'HSK4' && c.lesson_name === 'HSK 4 Vocabulary'));

  const others = await query("select course_id, count(*) as n from public.vocabulary where is_active group by course_id order by course_id");
  assert.deepEqual(others.rows.map((r) => [r.course_id, Number(r.n)]), [['zh-hsk1', 300], ['zh-hsk2', 200], ['zh-hsk3', 500], ['zh-hsk4', 1000]]);
});

test('6. Real staging & publication: all 1,600 HSK 5 words and 4,800 examples', async () => {
  const unpublished = await query("select is_published from public.courses where id = 'zh-hsk5'");
  assert.deepEqual(unpublished.rows, [{ is_published: false }]);

  const csvRaw = fs.readFileSync(HSK5_CSV_PATH, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(HSK5_MAPPING_PATH, 'utf8'));
  const items = mapCsvRowsToItems(parseCsv(csvRaw).rows, { mapping });
  assert.equal(items.length, 1600);
  assert.ok(items.every((i) => i.course_id === 'zh-hsk5' && i.level_id === 'HSK5' && i.language === 'zh'));

  const stageRes = await stageContent({ db, courseId: 'zh-hsk5', incomingItems: items, rawBuffer: Buffer.from(csvRaw, 'utf8'), operator: 'operator-alice' });
  assert.equal(stageRes.item_count, 1600);
  const pubRes = await publishStagedContent({ db, courseId: 'zh-hsk5', stageId: stageRes.stage_id, operator: 'operator-alice', reason: 'Initial publication of Chinese HSK 5 curriculum', backupDir: tempBackupDir });
  assert.equal(pubRes.version, 1);
  assert.equal(pubRes.inserted, 1600);

  const counts = await query("select count(*) as total, sum(jsonb_array_length(examples)) as examples from public.vocabulary where course_id = 'zh-hsk5' and is_active = true");
  assert.equal(Number(counts.rows[0].total), 1600);
  assert.equal(Number(counts.rows[0].examples), 4800);

  const client = await fetchPublishedCourseContent('zh-hsk5', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, true);
  assert.equal(client.items.length, 1600);
  assert.ok(client.items.every((c) => c.level === 'HSK5' && c.lesson_name === 'HSK 5 Vocabulary'));

  const others = await query("select course_id, count(*) as n from public.vocabulary where is_active group by course_id order by course_id");
  assert.deepEqual(others.rows.map((r) => [r.course_id, Number(r.n)]), [['zh-hsk1', 300], ['zh-hsk2', 200], ['zh-hsk3', 500], ['zh-hsk4', 1000], ['zh-hsk5', 1600]]);
});

test('7. Real staging & publication: all 1,800 HSK 6 words and 5,400 examples', async () => {
  const unpublished = await query("select is_published from public.courses where id = 'zh-hsk6'");
  assert.deepEqual(unpublished.rows, [{ is_published: false }]);

  const csvRaw = fs.readFileSync(HSK6_CSV_PATH, 'utf8');
  const mapping = JSON.parse(fs.readFileSync(HSK6_MAPPING_PATH, 'utf8'));
  const items = mapCsvRowsToItems(parseCsv(csvRaw).rows, { mapping });
  assert.equal(items.length, 1800);
  assert.ok(items.every((i) => i.course_id === 'zh-hsk6' && i.level_id === 'HSK6' && i.language === 'zh'));

  const stageRes = await stageContent({ db, courseId: 'zh-hsk6', incomingItems: items, rawBuffer: Buffer.from(csvRaw, 'utf8'), operator: 'operator-alice' });
  assert.equal(stageRes.item_count, 1800);
  const pubRes = await publishStagedContent({ db, courseId: 'zh-hsk6', stageId: stageRes.stage_id, operator: 'operator-alice', reason: 'Initial publication of Chinese HSK 6 curriculum', backupDir: tempBackupDir });
  assert.equal(pubRes.version, 1);
  assert.equal(pubRes.inserted, 1800);

  const counts = await query("select count(*) as total, sum(jsonb_array_length(examples)) as examples from public.vocabulary where course_id = 'zh-hsk6' and is_active = true");
  assert.equal(Number(counts.rows[0].total), 1800);
  assert.equal(Number(counts.rows[0].examples), 5400);

  const client = await fetchPublishedCourseContent('zh-hsk6', { client: createSupabaseDbWrapper(db) });
  assert.equal(client.isPublished, true);
  assert.equal(client.items.length, 1800);
  assert.ok(client.items.every((c) => c.level === 'HSK6' && c.lesson_name === 'HSK 6 Vocabulary'));

  const others = await query("select course_id, count(*) as n from public.vocabulary where is_active group by course_id order by course_id");
  assert.deepEqual(others.rows.map((r) => [r.course_id, Number(r.n)]), [['zh-hsk1', 300], ['zh-hsk2', 200], ['zh-hsk3', 500], ['zh-hsk4', 1000], ['zh-hsk5', 1600], ['zh-hsk6', 1800]]);
});
