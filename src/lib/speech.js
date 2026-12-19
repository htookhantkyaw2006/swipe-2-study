import { readPreferences, SPEECH_RATES } from './preferencesDefaults.js';
import { getCourse } from '../courses/index.js';
import { getActiveLanguageId } from './activeLanguage.js';

/* ---------------------------------------------------------------
   SPEECH
   ---------------------------------------------------------------
   Single entry point for reading the target language aloud, so the
   Audio settings (speech rate, accent) apply everywhere.

   The voice follows the active course: zh-CN or zh-TW for Chinese,
   ja-JP for Japanese. A stored accent that does not belong to the
   current course is ignored rather than used — a Chinese voice
   reading Japanese would be worse than silence.

   Reads preferences from storage rather than context because this
   runs from plain event handlers outside the React tree.
   --------------------------------------------------------------- */

/** The speech-synthesis language code for the active course. */
export function speechLang() {
  const course = getCourse(getActiveLanguageId());
  const chosen = readPreferences().accentByLanguage?.[course.id];
  const valid = course.speech.accents.some((a) => a.value === chosen);
  return valid ? chosen : course.speech.defaultAccent;
}

/* ---------------------------------------------------------------
   VOICE CHOICE
   ---------------------------------------------------------------
   Setting only utterance.lang leaves the pick to the browser, which
   takes the FIRST voice whose lang matches. On macOS that list is
   alphabetical, so "Eddy" — one of the cartoon character voices Apple
   ships — wins over Tingting (zh-CN) and Kyoko (ja-JP). Learners then
   hear a joke voice pronouncing the word they are trying to learn.

   So pick the voice ourselves: a real neural voice where the browser
   has one, else the platform's standard voice for the language, never
   a character voice.
   --------------------------------------------------------------- */

/* Apple's character voices. They match on lang like any other voice
   but are novelty accents, not reference pronunciation. */
const NOVELTY_VOICES = new Set([
  'Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos', 'Eddy',
  'Flo', 'Good News', 'Grandma', 'Grandpa', 'Jester', 'Junior', 'Organ',
  'Reed', 'Rocko', 'Sandy', 'Shelley', 'Superstar', 'Trinoids', 'Whisper',
  'Wobble', 'Zarvox'
]);

/* A character voice is listed as "Eddy (Chinese (China mainland))", so
   compare on the bare name before the parenthesis. */
const baseVoiceName = (name) => String(name || '').split('(')[0].trim();

/* The standard system voices, in preference order per language. */
const PREFERRED_VOICES = {
  zh: ['Tingting', 'Ting-Ting', 'Meijia', 'Mei-Jia', 'Sinji', 'Li-mu', 'Yu-shu'],
  ja: ['Kyoko', 'O-ren', 'Otoya', 'Hattori'],
  en: ['Samantha', 'Alex', 'Daniel', 'Karen']
};

const scoreVoice = (voice, langCode) => {
  const name = String(voice.name || '');
  const base = baseVoiceName(name);
  const lang = String(voice.lang || '').toLowerCase();
  const want = langCode.toLowerCase();

  if (NOVELTY_VOICES.has(base)) return -1;

  let score = 0;
  // Exact region match ("zh-CN") beats a same-language one ("zh-TW").
  if (lang === want) score += 100;
  else if (lang.split('-')[0] === want.split('-')[0]) score += 40;
  else return -1;

  // Chrome and Edge ship neural voices that are clearly better than the
  // bundled system ones.
  if (/^(Google|Microsoft)\b/i.test(name)) score += 50;
  if (/\b(Neural|Natural|Premium|Enhanced)\b/i.test(name)) score += 30;

  const preferred = PREFERRED_VOICES[want.split('-')[0]] || [];
  const rank = preferred.indexOf(base);
  if (rank >= 0) score += 25 - rank;

  if (voice.default) score += 5;
  return score;
};

/** The best available voice for a language code, or null if none fits. */
export function pickVoice(langCode, voices = null) {
  let list = voices;
  if (!list) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    try {
      list = window.speechSynthesis.getVoices();
    } catch {
      return null;
    }
  }
  // getVoices() is empty until the browser has loaded them; the next call
  // after onvoiceschanged will be populated, so just skip this time.
  if (!Array.isArray(list) || list.length === 0) return null;

  let best = null;
  let bestScore = 0;
  for (const voice of list) {
    const score = scoreVoice(voice, langCode);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

export function speak(text, { onStart = null, onEnd = null, onError = null, rate = null } = {}) {
  if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (onError && typeof onError === 'function') {
      onError(new Error('Speech synthesis is unavailable in this environment.'));
    }
    return;
  }

  // Cancel anything still playing so rapid taps do not queue up.
  try {
    window.speechSynthesis.cancel();
  } catch {}

  const utterance = new SpeechSynthesisUtterance(text);
  const lang = speechLang();
  utterance.lang = lang;

  // Without this the browser picks the first lang match, which is a
  // character voice on macOS. See pickVoice above.
  const voice = pickVoice(lang);
  if (voice) utterance.voice = voice;

  // If a numeric rate was explicitly provided, use it directly. Otherwise resolve from preference.
  if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
    utterance.rate = rate;
  } else {
    const { speechRate } = readPreferences();
    utterance.rate = SPEECH_RATES[speechRate] ?? 1;
  }

  if (onStart && typeof onStart === 'function') {
    utterance.onstart = () => onStart();
  }
  if (onEnd && typeof onEnd === 'function') {
    utterance.onend = () => onEnd();
  }
  if (onError && typeof onError === 'function') {
    utterance.onerror = (e) => onError(e);
  }

  window.speechSynthesis.speak(utterance);
}

/** True when the user has asked for pronunciation to play automatically. */
export function shouldAutoPlay() {
  return readPreferences().autoPlayAudio === true;
}
