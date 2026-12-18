import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { isPublishedContentEnabled } from './publishedContentGate.js';
import {
  fetchPublishedCourseContent,
  resolvePublishedCourseId,
  SUPPORTED_PUBLISHED_COURSES,
} from './publishedContentService.js';
import { useLanguage } from './language.jsx';
import { readStoredCourse, writeStoredCourse, clearStoredCourse } from './publishedContentStorage.js';

const PublishedContentContext = createContext(null);

// Builds the starting cache from content saved on a previous visit. Saved
// courses are marked stale so they are shown at once and refreshed quietly.
function readSavedCourses() {
  const saved = {};
  for (const courseId of Object.keys(SUPPORTED_PUBLISHED_COURSES)) {
    const stored = readStoredCourse(courseId);
    if (stored) {
      saved[courseId] = {
        status: 'loaded',
        items: stored.items,
        version: stored.version,
        error: null,
        isPublished: true,
        stale: true,
      };
    }
  }
  return saved;
}

const DEFAULT_STATE = Object.freeze({
  status: 'idle', // 'idle' | 'loading' | 'loaded' | 'unpublished' | 'error'
  items: [],
  version: null,
  error: null,
  isPublished: false,
});

export function PublishedContentProvider({ children, client = null, enabledOverride = null, initialCache = null }) {
  const { languageId } = useLanguage();
  const enabled = enabledOverride !== null ? enabledOverride : isPublishedContentEnabled();
  // Save courses between visits only in the real app, never when a test injects its own client or data.
  const persist = enabled && client === null && initialCache === null;

  // In-memory cache of published courses: { [courseId]: { status, items, version, error, isPublished, stale? } }
  const [startCache] = useState(() => initialCache || (persist ? readSavedCourses() : {}));
  const [cache, setCache] = useState(startCache);
  const cacheRef = useRef(startCache);
  const inFlightRef = useRef(new Map());
  const requestTokensRef = useRef(new Map());

  const getCourseState = useCallback((courseId) => {
    return cacheRef.current[courseId] || cache[courseId] || DEFAULT_STATE;
  }, [cache]);

  const updateCourseState = useCallback((courseId, statePatch) => {
    setCache((prev) => {
      const current = prev[courseId] || DEFAULT_STATE;
      const next = typeof statePatch === 'function' ? statePatch(current) : { ...current, ...statePatch };
      const nextCache = { ...prev, [courseId]: next };
      cacheRef.current = nextCache;
      return nextCache;
    });
  }, []);

  const loadCourse = useCallback(async (courseId, { force = false } = {}) => {
    if (!enabled) {
      return { ...DEFAULT_STATE, status: 'disabled' };
    }

    if (!SUPPORTED_PUBLISHED_COURSES[courseId]) {
      return { ...DEFAULT_STATE, status: 'unpublished' };
    }

    const current = cacheRef.current[courseId];
    // A course saved on a previous visit stays on screen while it refreshes.
    const isRefreshingSaved = Boolean(current?.stale && current.status === 'loaded');
    if (!force && !isRefreshingSaved && current && (current.status === 'loaded' || current.status === 'unpublished' || current.status === 'error')) {
      return current;
    }

    // Deduplicate concurrent in-flight requests for same courseId
    if (!force && inFlightRef.current.has(courseId)) {
      return inFlightRef.current.get(courseId);
    }

    // Update token to guard against stale responses on course switches
    const nextToken = (requestTokensRef.current.get(courseId) || 0) + 1;
    requestTokensRef.current.set(courseId, nextToken);

    if (!isRefreshingSaved) {
      updateCourseState(courseId, {
        status: 'loading',
        error: null,
      });
    }

    let fetchPromise;
    fetchPromise = (async () => {
      try {
        const result = await fetchPublishedCourseContent(courseId, { client });

        // Guard against stale response
        if (requestTokensRef.current.get(courseId) !== nextToken) {
          return cacheRef.current[courseId] || DEFAULT_STATE;
        }

        const nextState = {
          status: result.isPublished ? 'loaded' : 'unpublished',
          items: result.items,
          version: result.version,
          error: null,
          isPublished: result.isPublished,
          stale: false,
        };

        updateCourseState(courseId, nextState);
        if (persist) {
          if (result.isPublished) writeStoredCourse(courseId, result);
          else clearStoredCourse(courseId);
        }
        return nextState;
      } catch (err) {
        // Guard against stale error
        if (requestTokensRef.current.get(courseId) !== nextToken) {
          return cacheRef.current[courseId] || DEFAULT_STATE;
        }

        // Refresh failed (e.g. offline): keep showing the saved course.
        if (isRefreshingSaved) {
          return cacheRef.current[courseId] || DEFAULT_STATE;
        }

        const errorState = {
          status: 'error',
          items: [],
          version: null,
          error: err,
          isPublished: false,
        };

        updateCourseState(courseId, errorState);
        return errorState;
      } finally {
        if (inFlightRef.current.get(courseId) === fetchPromise) {
          inFlightRef.current.delete(courseId);
        }
      }
    })();

    inFlightRef.current.set(courseId, fetchPromise);
    return fetchPromise;
  }, [enabled, client, persist, updateCourseState]);

  const retry = useCallback((courseId) => {
    return loadCourse(courseId, { force: true });
  }, [loadCourse]);

  // When active language switches and gate is on, proactively load that language's in-scope courses
  // (e.g. HSK 1 and HSK 2 for Chinese) so level cards can show their word counts.
  useEffect(() => {
    if (!enabled) return;
    Object.values(SUPPORTED_PUBLISHED_COURSES)
      .filter((c) => c.languageId === languageId)
      .forEach((c) => {
        loadCourse(c.courseId).catch(() => {});
      });
  }, [enabled, languageId, loadCourse]);

  const contextValue = useMemo(() => ({
    enabled,
    getCourseState,
    loadCourse,
    retry,
  }), [enabled, getCourseState, loadCourse, retry]);

  return (
    <PublishedContentContext.Provider value={contextValue}>
      {children}
    </PublishedContentContext.Provider>
  );
}

/**
 * Main hook to access published content service and state.
 */
export function usePublishedContent() {
  const ctx = useContext(PublishedContentContext);
  if (!ctx) {
    // Return graceful disabled fallback if used outside provider
    return {
      enabled: false,
      getCourseState: () => DEFAULT_STATE,
      loadCourse: async () => DEFAULT_STATE,
      retry: async () => DEFAULT_STATE,
    };
  }
  return ctx;
}

/**
 * Convenient hook to consume a specific level's published content.
 * Accepts courseId ('zh-hsk1', 'zh-hsk2', 'zh-hsk3', 'zh-hsk4', 'zh-hsk5', 'zh-hsk6', 'ja-n5', 'ja-n4', 'ja-n3', 'ja-n2', 'ja-n1') or levelId ('HSK1', 'HSK2', 'HSK3', 'HSK4', 'HSK5', 'HSK6', 'N5', 'N4', 'N3', 'N2', 'N1') with current language.
 */
export function usePublishedCourse(courseIdOrLevelId) {
  const { languageId } = useLanguage();
  const { enabled, getCourseState, loadCourse, retry } = usePublishedContent();

  const courseId = SUPPORTED_PUBLISHED_COURSES[courseIdOrLevelId]
    ? courseIdOrLevelId
    : resolvePublishedCourseId(languageId, courseIdOrLevelId);

  const isInScope = Boolean(courseId);
  const state = courseId ? getCourseState(courseId) : DEFAULT_STATE;

  useEffect(() => {
    if (enabled && courseId && (state.status === 'idle' || state.stale)) {
      loadCourse(courseId).catch(() => {});
    }
  }, [enabled, courseId, state.status, state.stale, loadCourse]);

  const handleRetry = useCallback(() => {
    if (courseId) {
      return retry(courseId);
    }
    return Promise.resolve();
  }, [courseId, retry]);

  return {
    enabled,
    isInScope,
    courseId,
    status: enabled ? state.status : 'disabled',
    items: state.items,
    version: state.version,
    error: state.error,
    isPublished: state.isPublished,
    isLoading: enabled && state.status === 'loading',
    isLoaded: enabled && state.status === 'loaded',
    isUnpublished: enabled && state.status === 'unpublished',
    isError: enabled && state.status === 'error',
    retry: handleRetry,
  };
}
