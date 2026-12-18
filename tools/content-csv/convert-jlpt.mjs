#!/usr/bin/env node
/**
 * Converts a client JLPT vocabulary sheet into the import CSV + mapping JSON.
 *
 * Usage: node tools/content-csv/convert-jlpt.mjs <level-number>
 *   e.g. node tools/content-csv/convert-jlpt.mjs 4
 *
 * Source:  tools/content-csv/data/swipe2study_N<n>_vocab.csv (kept unchanged)
 * Outputs: tools/content-csv/data/N<n>_Swipe2Study_import.csv
 *          tools/content-csv/data/N<n>_Swipe2Study_mapping.json
 *
 * This is convert-n5.mjs generalised to any JLPT level, with the same output
 * shape, the same ID formula and the same reading policy. N5 keeps its own
 * script (convert-n5.mjs) because its published IDs were reconciled against an
 * earlier registry; this one is for the levels added after it.
 *
 * Source columns: level,character,kana,pronunciation,part_of_speech,definition,
 *   burmese_definition, then ex1..ex3 _text/_reading/_romaji/_english/_burmese.
 * IDs: ja-n<n>-<sha256(JSON.stringify([course_id, character, kana, sense_ordinal])).slice(0, 24)>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

const SOURCE_HEADERS = [
  'level', 'character', 'kana', 'pronunciation', 'part_of_speech', 'definition', 'burmese_definition',
  'ex1_text', 'ex1_reading', 'ex1_romaji', 'ex1_english', 'ex1_burmese',
  'ex2_text', 'ex2_reading', 'ex2_romaji', 'ex2_english', 'ex2_burmese',
  'ex3_text', 'ex3_reading', 'ex3_romaji', 'ex3_english', 'ex3_burmese',
];
const IMPORT_HEADERS = [
  'id', 'course_id', 'language', 'level_id', 'written_form', 'reading',
  'meaning_english', 'meaning_burmese', 'audio_path', 'examples_json', 'sort_order',
];

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, CRLF/LF). */
export function parseSourceCsv(text) {
  const src = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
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
 * Deterministic per-sense ID hash. The sense ordinal is always part of the
 * payload, exactly as convert-n5.mjs computes it, so a word that later gains a
 * second meaning does not change the ID of its first.
 */
export function computeJlptItemId(courseId, writtenForm, kana, senseOrdinal = 1) {
  const hash = crypto.createHash('sha256')
    .update(JSON.stringify([courseId, writtenForm, kana, senseOrdinal]))
    .digest('hex')
    .slice(0, 24);
  return { id: `${courseId}-${hash}`, hash };
}

export function convertJlptDataset(levelNumber, { dataDir = DATA_DIR } = {}) {
  const n = Number(levelNumber);
  if (n === 5) throw new Error('N5 is converted by convert-n5.mjs, which owns its reconciled IDs.');
  if (!Number.isInteger(n) || n < 1 || n > 4) throw new Error(`JLPT level must be 1-4, got '${levelNumber}'`);
  const levelId = `N${n}`;
  const courseId = `ja-n${n}`;
  const sourcePath = path.join(dataDir, `swipe2study_${levelId}_vocab.csv`);
  const importPath = path.join(dataDir, `${levelId}_Swipe2Study_import.csv`);
  const mappingPath = path.join(dataDir, `${levelId}_Swipe2Study_mapping.json`);

  if (!fs.existsSync(sourcePath)) throw new Error(`Source CSV not found at: ${sourcePath}`);
  const rawBuffer = fs.readFileSync(sourcePath);
  const [header, ...body] = parseSourceCsv(rawBuffer.toString('utf8'));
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
    const [level, character, kana, pronunciation, partOfSpeech, english, burmese] = f;
    if (level !== levelId) throw new Error(`Row ${sourceRow}: expected level '${levelId}', got '${level}'`);
    if (!character || !kana || !pronunciation || !english || !burmese) {
      throw new Error(`Row ${sourceRow}: character, kana, pronunciation, definition and burmese_definition are required`);
    }

    const key = JSON.stringify([character, kana]);
    const earlier = seen.get(key) ?? [];
    if (earlier.some((r) => r.meaning_english === english)) {
      throw new Error(`Row ${sourceRow}: exact duplicate of an earlier row (${character} ${kana} "${english}")`);
    }
    const senseOrdinal = earlier.length + 1;

    const examples = [];
    for (let e = 0; e < 3; e++) {
      const [text, exKana, exRomaji, exEnglish, exBurmese] = f.slice(7 + e * 5, 12 + e * 5);
      if (!text && !exKana && !exRomaji && !exEnglish && !exBurmese) continue;
      if (!text) throw new Error(`Row ${sourceRow}: example ${e + 1} has no Japanese text`);
      if (!exEnglish) throw new Error(`Row ${sourceRow}: example ${e + 1} has no English`);
      if (!exBurmese) throw new Error(`Row ${sourceRow}: example ${e + 1} has no Burmese`);
      // `reading` mirrors romaji, the field the card renderer shows; kana and
      // romaji are both kept so nothing from the source sheet is lost.
      examples.push({
        text,
        reading: exRomaji,
        kana: exKana,
        romaji: exRomaji,
        english: exEnglish,
        burmese: exBurmese,
      });
    }
    totalExamples += examples.length;

    const { id, hash } = computeJlptItemId(courseId, character, kana, senseOrdinal);
    const sortOrder = sourceRow * 10;

    // Import reading is kana, as the Japanese speech and card mapping requires.
    lines.push([
      id, courseId, 'ja', levelId, character, kana, english, burmese, '',
      JSON.stringify(examples), sortOrder,
    ].map(escapeCsvField).join(','));

    const record = {
      source_row: sourceRow,
      source_csv_line: sourceRow + 1,
      id,
      hash,
      sense_ordinal: senseOrdinal,
      natural_identity: { written_form: character, kana },
      word_metadata: { kana, romaji: pronunciation, part_of_speech: partOfSpeech },
      part_of_speech: partOfSpeech,
      meaning_english: english,
      meaning_burmese: burmese,
      examples_count: examples.length,
      sort_order: sortOrder,
      audio_path: null,
      planned_audio_path: `audio/ja/n${n}/${id}.mp3`,
      ...(senseOrdinal > 1 ? { sense_index: senseOrdinal } : {}),
    };
    records.push(record);
    seen.set(key, [...earlier, record]);
  });

  const sameIdentityPairs = [...seen.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({
      written_form: group[0].natural_identity.written_form,
      kana: group[0].natural_identity.kana,
      ids: group.map((r) => r.id),
    }));

  const exampleId = records[0]?.id ?? `${courseId}-<hash>`;
  const mapping = {
    course_id: courseId,
    level_id: levelId,
    language: 'ja',
    source_sha256: crypto.createHash('sha256').update(rawBuffer).digest('hex'),
    total_records: records.length,
    total_examples: totalExamples,
    id_policy: 'Initial IDs hash course, written form, kana and sense ordinal. The persisted mapping is authoritative thereafter. Never regenerate IDs from edited content or current row positions.',
    reading_policy: 'Import reading is kana, as required by the Japanese speech/card mapping. Word romaji and part of speech are kept in word_metadata; example kana and romaji are both preserved in examples_json.',
    id_generation: {
      strategy: 'deterministic_sha256',
      format: `${courseId}-<sha256(JSON.stringify([course_id, character, kana, sense_ordinal])).slice(0, 24)>`,
    },
    audio_attachment_convention: {
      serving_location: `public/audio/ja/n${n}/<id>.mp3`,
      csv_relative_path: `audio/ja/n${n}/<id>.mp3`,
      filename_pattern: '<id>.mp3',
      example: `audio/ja/n${n}/${exampleId}.mp3`,
      serving_convention: 'same_origin_static_asset',
      note: 'Static assets under public/ are served at origin root (/audio/...). The wordAudio helper resolves CSV relative paths against origin root, so the URL is the same from any route.',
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
    const result = convertJlptDataset(process.argv[2]);
    console.log(`${result.levelId}: ${result.total} words, ${result.totalExamples} examples`);
    console.log(`  ${path.relative(process.cwd(), result.importPath)}`);
    console.log(`  ${path.relative(process.cwd(), result.mappingPath)}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
