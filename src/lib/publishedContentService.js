import { getSupabaseClient } from './supabase.js';

export const SUPPORTED_PUBLISHED_COURSES = Object.freeze({
  'zh-hsk1': { courseId: 'zh-hsk1', languageId: 'zh', levelId: 'HSK1' },
  'zh-hsk2': { courseId: 'zh-hsk2', languageId: 'zh', levelId: 'HSK2' },
  'zh-hsk3': { courseId: 'zh-hsk3', languageId: 'zh', levelId: 'HSK3' },
  'zh-hsk4': { courseId: 'zh-hsk4', languageId: 'zh', levelId: 'HSK4' },
  'zh-hsk5': { courseId: 'zh-hsk5', languageId: 'zh', levelId: 'HSK5' },
  'zh-hsk6': { courseId: 'zh-hsk6', languageId: 'zh', levelId: 'HSK6' },
  'ja-n5': { courseId: 'ja-n5', languageId: 'ja', levelId: 'N5' },
  'ja-n4': { courseId: 'ja-n4', languageId: 'ja', levelId: 'N4' },
  'ja-n3': { courseId: 'ja-n3', languageId: 'ja', levelId: 'N3' },
  'ja-n2': { courseId: 'ja-n2', languageId: 'ja', levelId: 'N2' },
  'ja-n1': { courseId: 'ja-n1', languageId: 'ja', levelId: 'N1' },
});

const LESSON_NAMES = Object.freeze({
  'zh-hsk1': 'HSK 1 Vocabulary',
  'zh-hsk2': 'HSK 2 Vocabulary',
  'zh-hsk3': 'HSK 3 Vocabulary',
  'zh-hsk4': 'HSK 4 Vocabulary',
  'zh-hsk5': 'HSK 5 Vocabulary',
  'zh-hsk6': 'HSK 6 Vocabulary',
  'ja-n5': 'JLPT N5 Vocabulary',
  'ja-n4': 'JLPT N4 Vocabulary',
  'ja-n3': 'JLPT N3 Vocabulary',
  'ja-n2': 'JLPT N2 Vocabulary',
  'ja-n1': 'JLPT N1 Vocabulary',
});

/**
 * Resolves app language + level identifier to a supported published course ID.
 * Returns null if the level is not an in-scope published course.
 */
export function resolvePublishedCourseId(languageId, levelId) {
  if (!levelId) return null;
  const lang = languageId ? String(languageId).toLowerCase() : null;
  const lvl = String(levelId).trim().toUpperCase();

  // JLPT levels: 'N5', 'JLPT N5' or 'JLPTN5', if that level is supported
  const jlptMatch = lvl.match(/^(?:JLPT ?)?N(\d)$/);
  if (jlptMatch) {
    const courseId = `ja-n${jlptMatch[1]}`;
    return SUPPORTED_PUBLISHED_COURSES[courseId] ? courseId : null;
  }
  // HSK levels: 'HSK3', 'HSK 3', or a bare '3' for Chinese, if that level is supported
  const hskMatch = lvl.match(/^HSK ?(\d)$/) || (lang === 'zh' ? lvl.match(/^(\d)$/) : null);
  if (hskMatch) {
    const courseId = `zh-hsk${hskMatch[1]}`;
    return SUPPORTED_PUBLISHED_COURSES[courseId] ? courseId : null;
  }
  // A bare number for Japanese, the way a bare number works for Chinese
  if (lang === 'ja') {
    const bare = lvl.match(/^(\d)$/);
    if (bare) {
      const courseId = `ja-n${bare[1]}`;
      return SUPPORTED_PUBLISHED_COURSES[courseId] ? courseId : null;
    }
  }
  return null;
}

/**
 * Checks whether a language + level is in-scope for published content integration.
 */
export function isPublishedCourseLevel(languageId, levelId) {
  return Boolean(resolvePublishedCourseId(languageId, levelId));
}

export const isLevelAvailable = isPublishedCourseLevel;

/**
 * Maps a public.vocabulary database record into the client's flashcard card contract.
 */
export function mapVocabularyToCard(vocab, courseData, index = 0) {
  if (!vocab || typeof vocab !== 'object') {
    throw new TypeError('Vocabulary record must be an object');
  }

  const knownCourse = SUPPORTED_PUBLISHED_COURSES[vocab.course_id];
  const isJa = (courseData?.language || knownCourse?.languageId || 'zh') === 'ja';
  const reading = vocab.reading || '';
  const levelId = courseData?.level_id || knownCourse?.levelId || 'N5';

  // Handle Japanese kana and romaji cleanly without mislabelling
  const kana = vocab.kana || (isJa ? reading : undefined);
  const romaji = vocab.romaji || (isJa && vocab.pronunciation && vocab.pronunciation !== reading ? vocab.pronunciation : undefined);
  const pronunciation = vocab.pronunciation || romaji || reading;
  const partOfSpeech = vocab.part_of_speech || undefined;
  const senseKey = vocab.sense_key || undefined;

  return {
    id: vocab.id,
    card_id: vocab.id,
    course_id: vocab.course_id,
    language: courseData?.language || knownCourse?.languageId || 'ja',
    level: levelId,
    character: vocab.written_form,
    pronunciation,
    reading: romaji || reading,
    ...(isJa ? { kana } : {}),
    ...(romaji ? { romaji } : {}),
    ...(partOfSpeech ? { part_of_speech: partOfSpeech } : {}),
    ...(senseKey ? { sense_key: senseKey } : {}),
    definition: vocab.meaning_english || '',
    burmese_definition: vocab.meaning_burmese || '',
    audio_path: vocab.audio_path || null,
    examples: Array.isArray(vocab.examples) ? vocab.examples : [],
    sort_order: typeof vocab.sort_order === 'number' ? vocab.sort_order : index,
    card_order: index + 1,
    lesson_order: 1,
    lesson_name: LESSON_NAMES[vocab.course_id] || 'JLPT N5 Vocabulary',
    is_active: Boolean(vocab.is_active),
  };
}

/**
 * Loads published course content for a supported course (zh-hsk1, zh-hsk2, ja-n5).
 * Uses public read permissions (anon / authenticated) and handles complete pagination.
 *
 * Returns:
 *   { isPublished: boolean, version: number | null, items: Card[], courseId: string }
 */
export const MAX_PUBLICATION_RETRIES = 3;

function formatDecimalString(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export async function fetchPublishedCourseContent(courseId, { client = null, pageSize = 1000, maxRetries = MAX_PUBLICATION_RETRIES } = {}) {
  if (!SUPPORTED_PUBLISHED_COURSES[courseId]) {
    throw new Error(`Unsupported published course '${courseId}'. Only ${Object.keys(SUPPORTED_PUBLISHED_COURSES).join(', ')} are permitted.`);
  }

  const dbClient = client || getSupabaseClient();
  if (!dbClient) {
    throw new Error('Supabase client is required to fetch published content.');
  }

  let attempt = 0;
  while (attempt <= maxRetries) {
    attempt++;

    // 1. Verify course exists and is published in public.courses
    const { data: courseData, error: courseError } = await dbClient
      .from('courses')
      .select('id, language, level_id, title, is_published, content_version, updated_at, publication_seq')
      .eq('id', courseId)
      .maybeSingle();

    if (courseError) {
      throw new Error(`Failed to query course '${courseId}': ${courseError.message}`);
    }

    if (!courseData || !courseData.is_published) {
      return {
        isPublished: false,
        version: null,
        items: [],
        courseId,
      };
    }

    // 2. Fetch active vocabulary items with complete pagination and publication consistency checks
    const allRows = [];
    let from = 0;
    let inconsistent = false;

    while (true) {
      let rows;
      const res = await dbClient
        .from('vocabulary')
        .select('id, course_id, written_form, reading, meaning_english, meaning_burmese, audio_path, examples, sort_order, is_active, kana, romaji, part_of_speech')
        .eq('course_id', courseId)
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);

      if (res.error) {
        if (courseId === 'ja-n5') {
          throw new Error(`Database schema missing required Japanese linguistic columns for course 'ja-n5'. Ensure migration 20261102000200_vocabulary_japanese_fields.sql is applied. Details: ${res.error.message}`);
        }
        // Fallback for database instances where optional linguistic columns are not yet present (e.g. legacy Chinese-only deployments)
        const fallback = await dbClient
          .from('vocabulary')
          .select('id, course_id, written_form, reading, meaning_english, meaning_burmese, audio_path, examples, sort_order, is_active')
          .eq('course_id', courseId)
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1);

        if (fallback.error) {
          throw new Error(`Failed to query vocabulary for course '${courseId}': ${fallback.error.message}`);
        }
        rows = fallback.data;
      } else {
        rows = res.data;
      }

      if (rows && rows.length > 0) {
        allRows.push(...rows);
      }

      // Check if course publication changed concurrently (publish or rollback)
      const { data: verifyCourse, error: verifyError } = await dbClient
        .from('courses')
        .select('id, is_published, content_version, updated_at, publication_seq')
        .eq('id', courseId)
        .maybeSingle();

      if (verifyError) {
        throw new Error(`Failed to verify course publication status: ${verifyError.message}`);
      }

      const initialVer = formatDecimalString(courseData.content_version) ?? '';
      const currentVer = formatDecimalString(verifyCourse?.content_version) ?? '';
      const initialUpdated = formatDecimalString(courseData.updated_at) ?? '';
      const currentUpdated = formatDecimalString(verifyCourse?.updated_at) ?? '';
      const initialSeq = formatDecimalString(courseData.publication_seq);
      const currentSeq = formatDecimalString(verifyCourse?.publication_seq);

      const hasSeqMismatch = Boolean(initialSeq !== currentSeq && (initialSeq !== null || currentSeq !== null));
      const hasVerMismatch = Boolean(initialVer !== currentVer);
      const hasUpdatedMismatch = Boolean(initialUpdated && currentUpdated && initialUpdated !== currentUpdated);

      if (
        !verifyCourse ||
        !verifyCourse.is_published ||
        hasSeqMismatch ||
        hasVerMismatch ||
        hasUpdatedMismatch
      ) {
        inconsistent = true;
        break;
      }

      if (!rows || rows.length < pageSize) {
        break;
      }
      from += pageSize;
    }

    if (inconsistent) {
      if (attempt > maxRetries) {
        throw new Error('Course publication changed concurrently during retrieval. Please retry.');
      }
      continue;
    }

    const items = allRows.map((vocab, index) => mapVocabularyToCard(vocab, courseData, index));

    return {
      isPublished: true,
      version: Number(courseData.content_version),
      items,
      courseId,
    };
  }

  throw new Error('Course publication changed concurrently during retrieval. Please retry.');
}

