#!/usr/bin/env node
/**
 * Converts a client HSK vocabulary sheet into the import CSV + mapping JSON.
 *
 * Usage: node tools/content-csv/convert-hsk.mjs <level-number>
 *   e.g. node tools/content-csv/convert-hsk.mjs 2
 *
 * Source:  tools/content-csv/data/HSK<n>_Swipe2Study_vocabulary.csv (kept unchanged)
 * Outputs: tools/content-csv/data/HSK<n>_Swipe2Study_import.csv
 *          tools/content-csv/data/HSK<n>_Swipe2Study_mapping.json
 *
 * Source columns: level,character,pronunciation,part_of_speech,definition,
 *   burmese_definition, then ex1..ex3 _text/_reading/_english/_burmese.
 * IDs: zh-hsk<n>-<sha256(JSON.stringify([course_id, written_form, reading])).slice(0, 24)>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

const SOURCE_HEADERS = [
  'level', 'character', 'pronunciation', 'part_of_speech', 'definition', 'burmese_definition',
  'ex1_text', 'ex1_reading', 'ex1_english', 'ex1_burmese',
  'ex2_text', 'ex2_reading', 'ex2_english', 'ex2_burmese',
  'ex3_text', 'ex3_reading', 'ex3_english', 'ex3_burmese',
];
const IMPORT_HEADERS = [
  'id', 'course_id', 'language', 'level_id', 'written_form', 'reading',
  'meaning_english', 'meaning_burmese', 'audio_path', 'examples_json', 'sort_order',
];

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, CRLF/LF). */
export function parseSourceCsv(text) {
  const src = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else { quoted = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (quoted) throw new Error('Unterminated quoted field at end of file');
  row.push(field);
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

function escapeCsvField(value) {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The first meaning of a word keeps the HSK 1 formula. A second meaning of the
 * same word + reading (e.g. 花 huā "flower" / "to spend") adds its meaning
 * number, the same way the N5 converter does.
 */
export function computeHskItemId(courseId, writtenForm, reading, senseIndex = 1) {
  const payload = senseIndex === 1 ? [courseId, writtenForm, reading] : [courseId, writtenForm, reading, senseIndex];
  const hash = crypto.createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 24);
  return { id: `${courseId}-${hash}`, hash };
}

export function convertHskDataset(levelNumber, { dataDir = DATA_DIR } = {}) {
  const n = Number(levelNumber);
  if (!Number.isInteger(n) || n < 1 || n > 9) throw new Error(`HSK level must be 1-9, got '${levelNumber}'`);
  const levelId = `HSK${n}`;
  const courseId = `zh-hsk${n}`;
  const sourcePath = path.join(dataDir, `${levelId}_Swipe2Study_vocabulary.csv`);
  const importPath = path.join(dataDir, `${levelId}_Swipe2Study_import.csv`);
  const mappingPath = path.join(dataDir, `${levelId}_Swipe2Study_mapping.json`);

  const [header, ...body] = parseSourceCsv(fs.readFileSync(sourcePath, 'utf8'));
  const headerNames = header.map((h) => h.trim());
  if (headerNames.join(',') !== SOURCE_HEADERS.join(',')) {
    throw new Error(`Unexpected source headers: ${headerNames.join(',')}`);
  }

  const seen = new Map();
  const records = [];
  const lines = [IMPORT_HEADERS.join(',')];
  let totalExamples = 0;

  body.forEach((fields, index) => {
    const sourceRow = index + 1;
    if (fields.length !== SOURCE_HEADERS.length) {
      throw new Error(`Row ${sourceRow}: expected ${SOURCE_HEADERS.length} columns, got ${fields.length}`);
    }
    const f = fields.map((v) => v.trim());
    const [level, character, pronunciation, partOfSpeech, english, burmese] = f;
    if (level !== levelId) throw new Error(`Row ${sourceRow}: expected level '${levelId}', got '${level}'`);
    if (!character || !pronunciation || !english || !burmese) {
      throw new Error(`Row ${sourceRow}: character, pronunciation, definition and burmese_definition are required`);
    }
    const key = JSON.stringify([character, pronunciation]);
    const earlier = seen.get(key) ?? [];
    if (earlier.some((r) => r.meaning_english === english)) {
      throw new Error(`Row ${sourceRow}: exact duplicate of an earlier row (${character} ${pronunciation} "${english}")`);
    }
    const senseIndex = earlier.length + 1;

    const examples = [];
    for (let e = 0; e < 3; e++) {
      const [text, reading, exEnglish, exBurmese] = f.slice(6 + e * 4, 10 + e * 4);
      if (!text && !reading && !exEnglish && !exBurmese) continue;
      examples.push({ text, reading, english: exEnglish, burmese: exBurmese });
    }
    totalExamples += examples.length;

    const { id, hash } = computeHskItemId(courseId, character, pronunciation, senseIndex);
    const sortOrder = sourceRow * 10;
    lines.push([
      id, courseId, 'zh', levelId, character, pronunciation, english, burmese, '',
      JSON.stringify(examples), sortOrder,
    ].map(escapeCsvField).join(','));

    const record = {
      source_row: sourceRow,
      source_csv_line: sourceRow + 1,
      id,
      hash,
      natural_identity: { written_form: character, reading: pronunciation },
      part_of_speech: partOfSpeech,
      meaning_english: english,
      meaning_burmese: burmese,
      examples_count: examples.length,
      sort_order: sortOrder,
      audio_path: null,
      planned_audio_path: `audio/zh/hsk${n}/${id}.mp3`,
      ...(senseIndex > 1 ? { sense_index: senseIndex } : {}),
    };
    records.push(record);
    seen.set(key, [...earlier, record]);
  });

  const sameIdentityPairs = [...seen.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      written_form: group[0].natural_identity.written_form,
      reading: group[0].natural_identity.reading,
      ids: group.map((r) => r.id),
    }));

  const exampleId = records[0]?.id ?? `${courseId}-<hash>`;
  const mapping = {
    course_id: courseId,
    level_id: levelId,
    language: 'zh',
    total_records: records.length,
    total_examples: totalExamples,
    id_generation: {
      strategy: 'deterministic_sha256',
      format: `${courseId}-<sha256(JSON.stringify([course_id, written_form, reading])).slice(0, 24)>`,
      reconciled_against_canonical: false,
      reconciled_count: 0,
      hosted_reconciliation_status: 'pending_before_publication',
    },
    audio_attachment_convention: {
      serving_location: `public/audio/zh/hsk${n}/<id>.mp3`,
      csv_relative_path: `audio/zh/hsk${n}/<id>.mp3`,
      filename_pattern: '<id>.mp3',
      example: `audio/zh/hsk${n}/${exampleId}.mp3`,
      serving_convention: 'same_origin_static_asset',
      note: 'Static assets under public/ are served at origin root (/audio/...). The application wordAudio helper resolves CSV relative paths against origin root, ensuring identical URL resolution regardless of current route. Hosted canonical-ID reconciliation remains pending.',
    },
    ...(sameIdentityPairs.length ? { intentional_same_identity_pairs: sameIdentityPairs } : {}),
    records,
  };

  fs.writeFileSync(importPath, `${lines.join('\n')}\n`);
  fs.writeFileSync(mappingPath, JSON.stringify(mapping, null, 2));
  return { courseId, levelId, importPath, mappingPath, total: records.length, totalExamples };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = convertHskDataset(process.argv[2]);
    console.log(`${result.levelId}: ${result.total} words, ${result.totalExamples} examples`);
    console.log(`  ${path.relative(process.cwd(), result.importPath)}`);
    console.log(`  ${path.relative(process.cwd(), result.mappingPath)}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
