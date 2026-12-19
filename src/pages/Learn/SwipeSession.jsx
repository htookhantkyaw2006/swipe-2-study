import React, { useState, useEffect, useRef, useContext } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, useMotionValue, useTransform, AnimatePresence, animate, usePresence, useReducedMotion, useDragControls } from 'framer-motion';
import { ChevronLeft, Check, X, Hand, Shuffle, Volume2, Bookmark, BookmarkMinus, Eye, EyeOff } from 'lucide-react';
import ProgressBar from '../../components/ui/ProgressBar';
import { db } from '../../lib/db';
import { speak } from '../../lib/speech';
import { playWordAudio } from '../../lib/wordAudio';
import { usePreferences } from '../../lib/preferences';
import { useCourse } from '../../lib/language';
import { getCourse } from '../../courses';
import { readingOf, textOf, kanaOf, fitFontCss, wordOf } from '../../lib/entry';
import { readSessionCards, buildNormalSessionCards, buildStudiedKeySet, studyWordKey, findSavedWord, buildSavedWordRecord } from '../../lib/studyWords';
import { phraseCards } from '../../lib/phraseCards';
import { recordWordAction } from '../../lib/vocabularyProgress';
import { usePublishedCourse } from '../../lib/publishedContentContext';
import { resolvePublishedCourseId } from '../../lib/publishedContentService';
import { AuthContext } from '../../lib/authContext';
import { storageOwner } from '../../lib/storageOwner';
import { trackEvent } from '../../lib/analytics';
import { safeNavigateBack } from '../../lib/navigation';

const ShuffleDeck = () => {
  const baseCardStyle = {
    position: 'absolute',
    width: '75%', maxWidth: '340px', maxHeight: '70vh', aspectRatio: '2/3',
    left: 0, right: 0, top: 0, bottom: 0, margin: 'auto',
    borderRadius: '24px',
    backgroundColor: '#FFFFFF',
    boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
    border: '1px solid #E0F2FE',
  };

  return (
    <div style={{ position: 'absolute', width: '100%', height: '100%', zIndex: 5, pointerEvents: 'none' }}>
      <motion.div
        style={baseCardStyle}
        animate={{ y: [0, 0, 10, 0] }}
        transition={{ duration: 0.5, times: [0, 0.3, 0.5, 1], ease: ["linear", "easeOut", [0.34, 1.56, 0.64, 1]] }}
      />
      <motion.div
        style={baseCardStyle}
        animate={{ x: [0, 0, 20, 0], rotate: [0, 0, 8, 0] }}
        transition={{ duration: 0.5, times: [0, 0.2, 0.5, 1], ease: ["linear", "easeOut", [0.34, 1.56, 0.64, 1]] }}
      />
      <motion.div
        style={baseCardStyle}
        animate={{ x: [0, 0, -20, 0], rotate: [0, 0, -8, 0] }}
        transition={{ duration: 0.5, times: [0, 0.1, 0.5, 1], ease: ["linear", "easeOut", [0.34, 1.56, 0.64, 1]] }}
      />
    </div>
  );
};

// Colour wash behind a card face's content while dragging. It sits under the
// content (the face isolates it) and only its opacity changes.
const tintLayer = { position: 'absolute', inset: 0, borderRadius: 'inherit', zIndex: -1, pointerEvents: 'none', willChange: 'opacity' };
const CardTint = ({ review, learned }) => (
  <>
    <motion.div aria-hidden="true" style={{ ...tintLayer, backgroundColor: '#FEE2E2', opacity: review }} />
    <motion.div aria-hidden="true" style={{ ...tintLayer, backgroundColor: '#DCFCE7', opacity: learned }} />
  </>
);

// Coloured glow around the card while dragging, faded in by opacity.
const glowLayer = { position: 'absolute', inset: 0, borderRadius: '24px', pointerEvents: 'none', willChange: 'opacity' };
const CardGlow = ({ review, learned }) => (
  <>
    <motion.div aria-hidden="true" style={{ ...glowLayer, boxShadow: '0 4px 32px rgba(239, 68, 68, 0.5)', opacity: review }} />
    <motion.div aria-hidden="true" style={{ ...glowLayer, boxShadow: '0 4px 32px rgba(34, 197, 94, 0.5)', opacity: learned }} />
  </>
);

const calculateExitDuration = (velocity, reducedMotion = false) => {
  if (reducedMotion) return 0;
  const v = Math.abs(velocity || 0);
  const transitDistance = typeof window !== 'undefined' ? window.innerWidth * 0.8 : 320;
  return v > 0 ? Math.min(Math.max(transitDistance / v, 0.2), 0.85) : 0.4;
};

const Flashcard = ({
  card,
  isActive,
  isRight,
  onSwipe,
  exitData,
  flipped,
  setFlipped,
  hasFlippedOnce,
  setHasFlippedOnce,
  shuffleState,
  dragOffset,
  reducedMotion,
  locked,
  isPhrases,
  isSaved,
  onToggleSave,
  onGestureDiagnostic,
  onScrollDiagnostic,
  scrollOnly = false,
  flatReveal = false
}) => {
  const { prefs } = usePreferences();
  const course = useCourse();
  const [isPresent, safeToRemove] = usePresence();

  useEffect(() => {
    if (!isPresent) {
      const v = Math.abs(exitData?.velocity || 0);
      const calculatedDuration = exitData?.duration != null
        ? exitData.duration
        : calculateExitDuration(v, reducedMotion);
      const timerMs = reducedMotion ? 10 : Math.round(Math.max(calculatedDuration * 1000 + 100, 450));
      const timer = setTimeout(() => {
        safeToRemove?.();
      }, timerMs);
      return () => clearTimeout(timer);
    }
  }, [isPresent, safeToRemove, reducedMotion, exitData]);

  const wantEnglish = prefs.translationLanguage !== 'burmese';
  const wantBurmese = prefs.translationLanguage !== 'english' && prefs.showBurmese;
  const showEnglish = wantEnglish || !wantBurmese;
  const showBurmese = wantBurmese;

  const cardRef = useRef(null);
  const pointerStartRef = useRef(null);
  const isDraggingRef = useRef(false);
  const isCancelledRef = useRef(false);
  const dragEndTimeRef = useRef(0);
  const lastFlipTimeRef = useRef(0);
  const lastDragInfoRef = useRef(null);
  const suppressTouchClickRef = useRef(false);
  const touchIntentRef = useRef({ axis: 'pending', prevented: 0 });
  const dragControls = useDragControls();
  const x = useMotionValue(0);

  useEffect(() => {
    const element = cardRef.current;
    if (!element || !isActive || !isPresent || locked || scrollOnly) return;

    // iOS can take over a pan-y gesture after horizontal dragging has started.
    // Claim horizontal touches before native scrolling cancels Motion's pointer
    // stream, while leaving vertical-first scrolling and multi-touch native.
    // The stable outer card keeps these listeners intact throughout a flip.
    let gesture = null;
    const reset = () => { gesture = null; };
    const start = (event) => {
      reset();
      touchIntentRef.current = { axis: 'pending', prevented: 0 };
      if (event.touches.length !== 1 || event.target.closest?.('button, a, input, select, textarea, [contenteditable="true"]')) return;
      const touch = event.touches[0];
      gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null };
    };
    const move = (event) => {
      if (!gesture) return;
      if (event.touches.length !== 1 || event.touches[0].identifier !== gesture.id) {
        reset();
        return;
      }
      const touch = event.touches[0];
      const dx = Math.abs(touch.clientX - gesture.x);
      const dy = Math.abs(touch.clientY - gesture.y);
      if (Math.hypot(dx, dy) > 6) suppressTouchClickRef.current = true;
      if (!gesture.axis) {
        if (Math.max(dx, dy) < 6 || dx === dy) return;
        gesture.axis = dx > dy ? 'x' : 'y';
        touchIntentRef.current.axis = gesture.axis;
        if (gesture.axis === 'y') {
          // Motion otherwise follows horizontal jitter during a native scroll.
          // Cancel without onDragEnd: scrolling must never commit a card.
          dragControls.cancel();
          x.stop();
          x.set(0);
          isDraggingRef.current = false;
        }
      }
      if (gesture.axis === 'x' && event.cancelable) {
        event.preventDefault();
        if (event.defaultPrevented) touchIntentRef.current.prevented += 1;
      }
    };
    element.addEventListener('touchstart', start, { capture: true, passive: true });
    element.addEventListener('touchmove', move, { capture: true, passive: false });
    element.addEventListener('touchend', reset, { capture: true, passive: true });
    element.addEventListener('touchcancel', reset, { capture: true, passive: true });
    element.addEventListener('pointercancel', reset, true);
    return () => {
      reset();
      element.removeEventListener('touchstart', start, true);
      element.removeEventListener('touchmove', move, true);
      element.removeEventListener('touchend', reset, true);
      element.removeEventListener('touchcancel', reset, true);
      element.removeEventListener('pointercancel', reset, true);
    };
  }, [isActive, isPresent, locked, scrollOnly, dragControls, x]);

  // Observe raw touch/scroll data without rendering on moves or scroll frames.
  // pointercancel is recorded, not treated as touchend: native scrolling may continue.
  useEffect(() => {
    const element = cardRef.current;
    if (!onScrollDiagnostic || !element || !isActive || !isPresent || locked) return;
    let trace = null;
    let settleTimer;
    const start = (event) => {
      clearTimeout(settleTimer);
      trace = null;
      if (event.touches.length !== 1 || event.target.closest?.('button, a, input, select, textarea, [contenteditable="true"]')) return;
      const answer = event.target.closest?.('.swipe-card__answer');
      if (!answer) return;
      const touch = event.touches[0];
      trace = { answer, id: touch.identifier, x: touch.clientX, y: touch.clientY,
        intent: scrollOnly ? { axis: 'scroll-only', prevented: 0 } : touchIntentRef.current,
        firstMoves: [], dx: 0, dy: 0, pointerCancelled: false,
        scrollStart: answer.scrollTop, scrollMin: answer.scrollTop, scrollMax: answer.scrollTop,
        scrollEvents: 0 };
    };
    const move = (event) => {
      if (!trace) return;
      const touch = Array.from(event.touches).find(point => point.identifier === trace.id);
      if (!touch) return;
      trace.dx = Math.round(touch.clientX - trace.x);
      trace.dy = Math.round(touch.clientY - trace.y);
      if (trace.firstMoves.length < 4) trace.firstMoves.push(`${trace.dx}/${trace.dy}`);
    };
    const scroll = (event) => {
      if (!trace || event.target !== trace.answer) return;
      trace.scrollEvents += 1;
      trace.scrollMin = Math.min(trace.scrollMin, trace.answer.scrollTop);
      trace.scrollMax = Math.max(trace.scrollMax, trace.answer.scrollTop);
    };
    const cancel = () => { if (trace) trace.pointerCancelled = true; };
    const finish = (event) => {
      if (!trace || Array.from(event.touches).some(point => point.identifier === trace.id)) return;
      const completed = trace;
      // One summary after release, including a short native momentum window.
      settleTimer = setTimeout(() => {
        if (trace !== completed) return;
        onScrollDiagnostic({ axis: completed.intent.axis, prevented: completed.intent.prevented,
          firstMoves: completed.firstMoves.join(' '), dx: completed.dx, dy: completed.dy,
          pointerCancelled: completed.pointerCancelled,
          scrollStart: Math.round(completed.scrollStart), scrollEnd: Math.round(completed.answer.scrollTop),
          scrollRange: Math.round(completed.scrollMax - completed.scrollMin),
          scrollLimit: Math.max(0, completed.answer.scrollHeight - completed.answer.clientHeight),
          scrollEvents: completed.scrollEvents });
        trace = null;
      }, 250);
    };
    element.addEventListener('touchstart', start, { capture: true, passive: true });
    element.addEventListener('touchmove', move, { capture: true, passive: true });
    element.addEventListener('touchend', finish, { capture: true, passive: true });
    element.addEventListener('touchcancel', finish, { capture: true, passive: true });
    element.addEventListener('pointercancel', cancel, true);
    element.addEventListener('scroll', scroll, true);
    return () => {
      clearTimeout(settleTimer);
      element.removeEventListener('touchstart', start, true);
      element.removeEventListener('touchmove', move, true);
      element.removeEventListener('touchend', finish, true);
      element.removeEventListener('touchcancel', finish, true);
      element.removeEventListener('pointercancel', cancel, true);
      element.removeEventListener('scroll', scroll, true);
    };
  }, [isActive, isPresent, locked, onScrollDiagnostic, scrollOnly]);

  // Opt-in, screen-only diagnostics. Never record card text, account data or tokens.
  const reportGesture = (reason, event, info = lastDragInfoRef.current) => {
    if (!onGestureDiagnostic) return;
    const round = (value) => Math.round(Number(value) || 0);
    onGestureDiagnostic({
      reason,
      face: flipped ? 'back' : 'front',
      event: event?.type || 'unknown',
      dx: round(info?.offset?.x),
      dy: round(info?.offset?.y),
      vx: round(info?.velocity?.x),
      threshold: round(window.innerWidth * 0.1),
      viewport: round(window.innerWidth),
      cardWidth: round(cardRef.current?.offsetWidth),
    });
  };

  const rotate = useTransform(x, [-300, 300], reducedMotion ? [0, 0] : [-15, 15]);
  // Drag feedback: red wash and glow to the left, green to the right. Only
  // opacity changes per frame, so the card is not repainted while dragging.
  const reviewTint = useTransform(x, [-100, 0], [1, 0]);
  const learnedTint = useTransform(x, [0, 100], [0, 1]);
  const reviewGlow = useTransform(x, [-200, 0], [1, 0]);
  const learnedGlow = useTransform(x, [0, 200], [0, 1]);

  useEffect(() => {
    if (isActive && isPresent) {
      return x.on('change', (latest) => {
        dragOffset.set(Math.abs(latest));
      });
    }
  }, [isActive, isPresent, x, dragOffset]);

  const maxDragRange = typeof window !== 'undefined' ? window.innerWidth * 0.3 : 100;
  const nextScale = useTransform(dragOffset, [0, maxDragRange], [0.95, 1]);
  const nextOpacity = useTransform(dragOffset, [0, maxDragRange], [0.5, 1]);

  const handleDragEnd = (event, info) => {
    dragEndTimeRef.current = performance.now();
    setTimeout(() => {
      isDraggingRef.current = false;
    }, 150);

    const isCancelled =
      event?.type === 'pointercancel' ||
      event?.type === 'touchcancel' ||
      (typeof event?.type === 'string' && event.type.toLowerCase().includes('cancel')) ||
      isCancelledRef.current;

    isCancelledRef.current = false;

    if (isCancelled || !isActive || locked) {
      reportGesture(isCancelled ? 'cancelled' : !isActive ? 'inactive' : 'locked', event, info);
      x.stop();
      animate(x, 0, { type: 'spring', stiffness: 500, damping: 30 });
      return;
    }

    const threshold = typeof window !== 'undefined' ? window.innerWidth * 0.1 : 40;
    const velocityThreshold = 800;
    const offset = info.offset.x;
    const velocity = info.velocity.x;

    // Displacement and velocity must agree; velocity alone with opposing displacement must not swipe.
    const isDragRight = offset > 0 && (offset > threshold && velocity > -250 || velocity > velocityThreshold);
    const isDragLeft = offset < 0 && (offset < -threshold && velocity < 250 || velocity < -velocityThreshold);

    if (isDragRight) {
      const duration = calculateExitDuration(velocity, reducedMotion);
      const accepted = onSwipe ? onSwipe('right', card, velocity) : false;
      reportGesture(accepted ? 'accepted-right' : 'commit-rejected', event, info);
      if (accepted) {
        x.stop();
        animate(x, (typeof window !== 'undefined' ? window.innerWidth : 400) + 100, { duration, ease: "easeOut" });
      } else {
        x.stop();
        animate(x, 0, { type: 'spring', stiffness: 500, damping: 30 });
      }
    } else if (isDragLeft) {
      const duration = calculateExitDuration(velocity, reducedMotion);
      const accepted = onSwipe ? onSwipe('left', card, velocity) : false;
      reportGesture(accepted ? 'accepted-left' : 'commit-rejected', event, info);
      if (accepted) {
        x.stop();
        animate(x, -(typeof window !== 'undefined' ? window.innerWidth : 400) - 100, { duration, ease: "easeOut" });
      } else {
        x.stop();
        animate(x, 0, { type: 'spring', stiffness: 500, damping: 30 });
      }
    } else {
      reportGesture(Math.abs(offset) <= threshold && Math.abs(velocity) <= velocityThreshold
        ? 'below-threshold' : 'direction-conflict', event, info);
    }
  };

  const activeAudioRef = useRef(null);
  useEffect(() => () => activeAudioRef.current?.cancel(), []);

  const playWord = (e) => {
    e.stopPropagation();
    activeAudioRef.current?.cancel();
    activeAudioRef.current = playWordAudio(card, { speakFn: speak });
  };

  if (!card) return null;

  const char = card.character || wordOf(card) || '';
  const reading = card.pronunciation ?? readingOf(card) ?? '';
  // The eye button in the session header hides the reading on the front of
  // the card only; the back still shows it, so you can flip to check.
  const frontReadingVisible = Boolean(prefs.showPinyin && reading) && prefs.showPinyinFront !== false;
  const wordLabel = char || 'word';
  const isBookmarked = isSaved === true;
  const isUnavailable = isSaved === null;

  // Front Content
  const frontContent = (
    <motion.div
      className="swipe-card__front"
      inert={flipped}
      style={{
        position: 'absolute', width: '100%', height: '100%', backfaceVisibility: 'hidden',
        WebkitBackfaceVisibility: 'hidden', transform: flatReveal ? 'none' : 'rotateY(0deg)',
        display: flatReveal && flipped ? 'none' : 'flex', flexDirection: 'column', padding: '24px',
        backgroundColor: '#FFFFFF', isolation: 'isolate',
        borderRadius: '24px',
        boxShadow: '0 8px 32px rgba(12, 74, 110, 0.08), 0 2px 8px rgba(12, 74, 110, 0.04)'
      }}
    >
      {isActive && <CardTint review={reviewTint} learned={learnedTint} />}
      {/* The character block below is pulled up by a negative margin and, as a
          later sibling, would paint over the bottom half of these controls and
          swallow their taps. Lift the row above it; the tints sit at z-index -1
          and stay behind. */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', position: 'relative', zIndex: 1 }}>
        <div style={{
          backgroundColor: '#0C4A6E', color: '#FFFFFF', padding: '4px 12px',
          borderRadius: '100px', fontSize: '0.75rem', fontWeight: 600,
          fontFamily: 'JetBrains Mono, monospace'
        }}>
          {card.level || course.levels[0]?.name || 'Level 1'}
        </div>
        <div className="swipe-card__actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {!isPhrases && (
            <button
              type="button"
              className={`swipe-bookmark${isUnavailable ? ' swipe-bookmark--unavailable' : isBookmarked ? ' swipe-bookmark--saved' : ''}`}
              disabled={!isActive || locked || isUnavailable}
              aria-pressed={isUnavailable ? undefined : (isBookmarked ? 'true' : 'false')}
              aria-label={isUnavailable ? `Bookmark status unavailable for ${wordLabel}` : `${isBookmarked ? 'Unsave' : 'Save'} ${wordLabel}`}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (!isActive || locked || isUnavailable) return;
                onToggleSave?.(card);
              }}
              style={{
                width: '36px', height: '36px', borderRadius: '50%',
                backgroundColor: isBookmarked ? '#D1FAE5' : '#F1F5F9',
                color: isBookmarked ? '#059669' : '#0C4A6E',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                boxShadow: '0 2px 6px rgba(12, 74, 110, 0.08)'
              }}
            >
              {isBookmarked ? <BookmarkMinus size={18} strokeWidth={2.5} /> : <Bookmark size={18} strokeWidth={2.5} />}
            </button>
          )}
          <button
            type="button"
            className="swipe-audio"
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
            }}
            onClick={playWord}
            aria-label={`Play pronunciation for ${wordLabel}`}
            style={{
              width: '36px', height: '36px', borderRadius: '50%',
              backgroundColor: '#0C4A6E', color: '#FFFFFF',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: 'none', cursor: 'pointer', transition: 'transform 0.1s, box-shadow 0.2s',
              boxShadow: '0 4px 12px rgba(12, 74, 110, 0.3)'
            }}
          >
            <Volume2 size={20} />
          </button>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', marginTop: '-20px', alignSelf: 'stretch', containerType: 'inline-size' }}>
        <h1 className="swipe-card__character" style={{ fontSize: fitFontCss(char, 72), margin: 0, color: '#0C4A6E', fontWeight: 800, textAlign: 'center', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
          {char}
        </h1>
        {kanaOf(card) && <p style={{ fontSize: '22px', color: '#0284C7', fontWeight: 600, margin: '8px 0 0 0' }}>{kanaOf(card)}</p>}
        {frontReadingVisible && <p style={{ fontSize: '20px', color: '#38BDF8', fontFamily: 'var(--font-reading)', margin: '8px 0 0 0' }}>{reading}</p>}
      </div>

      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
        color: '#BAE6FD', fontSize: '14px', fontWeight: 500,
        opacity: hasFlippedOnce ? 0 : 1, transition: 'opacity 0.3s'
      }}>
        <Hand size={16} />
        Tap to reveal
      </div>
    </motion.div>
  );

  // Back Content
  const backContent = (
    <motion.div
      className="swipe-card__back"
      inert={!flipped}
      style={{
        position: 'absolute', width: '100%', height: '100%',
        backfaceVisibility: flatReveal ? 'visible' : 'hidden',
        WebkitBackfaceVisibility: flatReveal ? 'visible' : 'hidden',
        transform: flatReveal ? 'none' : 'rotateY(180deg)',
        display: flatReveal && !flipped ? 'none' : undefined,
        backgroundColor: '#FFFFFF', isolation: 'isolate',
        borderRadius: '24px',
        boxShadow: '0 8px 32px rgba(12, 74, 110, 0.08), 0 2px 8px rgba(12, 74, 110, 0.04)', overflow: 'hidden'
      }}
    >
      {isActive && <CardTint review={reviewTint} learned={learnedTint} />}
      <div className="swipe-card__answer" style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', overflowY: 'auto', touchAction: 'pan-y pinch-zoom' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', padding: '24px 24px 0 24px', boxSizing: 'border-box' }}>
          <div style={{
            backgroundColor: '#0C4A6E', color: '#FFFFFF', padding: '4px 12px',
            borderRadius: '100px', fontSize: '0.75rem', fontWeight: 600,
            fontFamily: 'JetBrains Mono, monospace'
          }}>
            {card.level || course.levels[0]?.name || 'Level 1'}
          </div>
          <div className="swipe-card__actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {!isPhrases && (
              <button
                type="button"
                className={`swipe-bookmark${isUnavailable ? ' swipe-bookmark--unavailable' : isBookmarked ? ' swipe-bookmark--saved' : ''}`}
                disabled={!isActive || locked || isUnavailable}
                aria-pressed={isUnavailable ? undefined : (isBookmarked ? 'true' : 'false')}
                aria-label={isUnavailable ? `Bookmark status unavailable for ${wordLabel}` : `${isBookmarked ? 'Unsave' : 'Save'} ${wordLabel}`}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isActive || locked || isUnavailable) return;
                  onToggleSave?.(card);
                }}
                style={{
                  width: '36px', height: '36px', borderRadius: '50%',
                  backgroundColor: isBookmarked ? '#D1FAE5' : '#F1F5F9',
                  color: isBookmarked ? '#059669' : '#0C4A6E',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  border: 'none', cursor: 'pointer', transition: 'all 0.2s',
                  boxShadow: '0 2px 6px rgba(12, 74, 110, 0.08)'
                }}
              >
                {isBookmarked ? <BookmarkMinus size={18} strokeWidth={2.5} /> : <Bookmark size={18} strokeWidth={2.5} />}
              </button>
            )}
            <button
              type="button"
              className="swipe-audio"
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
              }}
              onClick={playWord}
              aria-label={`Play pronunciation for ${wordLabel}`}
              style={{
                width: '36px', height: '36px', borderRadius: '50%',
                backgroundColor: '#0C4A6E', color: '#FFFFFF',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                border: 'none', cursor: 'pointer', transition: 'transform 0.1s, box-shadow 0.2s',
                boxShadow: '0 4px 12px rgba(12, 74, 110, 0.3)'
              }}
            >
              <Volume2 size={20} />
            </button>
          </div>
        </div>
        <div style={{ padding: '12px 24px 24px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0, containerType: 'inline-size' }}>
          <h2 style={{ fontSize: fitFontCss(char, 48), color: '#0C4A6E', fontWeight: 700, margin: 0, lineHeight: 1, whiteSpace: 'nowrap' }}>
            {char}
          </h2>
          {kanaOf(card) && <p style={{ fontSize: '18px', color: '#0284C7', fontWeight: 600, margin: '6px 0 0 0' }}>{kanaOf(card)}</p>}
          {prefs.showPinyin && reading && <p style={{ fontSize: '18px', color: '#38BDF8', fontFamily: 'var(--font-reading)', margin: '4px 0 16px 0' }}>{reading}</p>}

          <div style={{ width: '100%', height: '1px', backgroundColor: '#BAE6FD', marginBottom: '16px', margin: '0 24px 16px 24px' }}></div>

          {showEnglish && (card.definition || card.meaning_english) && (
            <p style={{ fontSize: '22px', color: '#0C4A6E', fontWeight: 600, margin: '0 0 4px 0', textAlign: 'center' }}>
              {card.definition || card.meaning_english}
            </p>
          )}
          {showBurmese && (card.burmese_definition || card.meaning_burmese) && (
            <p style={{ fontSize: '18px', color: '#0284C7', fontWeight: 400, margin: 0, textAlign: 'center' }}>
              {card.burmese_definition || card.meaning_burmese}
            </p>
          )}
        </div>

        {card.examples && card.examples.length > 0 && (
          <div className="swipe-card__examples" style={{ padding: '0 24px 24px 24px', flexShrink: 0 }}>
            <h3 style={{ fontSize: '14px', color: '#38BDF8', fontWeight: 500, margin: '0 0 12px 0' }}>Examples</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {card.examples.map((ex, idx) => (
                <div key={idx} style={{ backgroundColor: '#F0F9FF', borderRadius: '12px', padding: '16px', paddingRight: '56px', display: 'flex', flexDirection: 'column', gap: '4px', position: 'relative' }}>
                  <button
                    type="button"
                    className="swipe-audio swipe-audio--example"
                    onPointerDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
                    }}
                    onClick={(e) => { e.stopPropagation(); playWordAudio(ex, { speakFn: speak }); }}
                    title="Play sentence"
                    aria-label={`Play sentence: ${textOf(ex)}`}
                    style={{
                      position: 'absolute', top: '10px', right: '10px',
                      width: '34px', height: '34px', borderRadius: '50%',
                      backgroundColor: '#FFFFFF', color: 'var(--color-primary-blue)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: 'none', cursor: 'pointer', padding: 0,
                      boxShadow: '0 2px 6px rgba(3, 105, 161, 0.15)',
                      transition: 'background-color 0.2s, color 0.2s'
                    }}
                  >
                    <Volume2 size={16} strokeWidth={2.5} />
                  </button>
                  <p style={{ fontSize: '16px', color: '#0C4A6E', fontWeight: 500, margin: 0 }}>{textOf(ex)}</p>
                  {prefs.showPinyin && readingOf(ex) && <p style={{ fontSize: '14px', color: '#38BDF8', fontFamily: 'var(--font-reading)', margin: 0 }}>{readingOf(ex)}</p>}
                  {showEnglish && (ex.english || ex.meaning_english) && <p style={{ fontSize: '14px', color: '#0C4A6E', fontWeight: 400, margin: 0 }}>{ex.english || ex.meaning_english}</p>}
                  {showBurmese && (ex.burmese || ex.meaning_burmese) && <p className="swipe-example__burmese" style={{ fontSize: '14px', color: '#0284C7', fontWeight: 400, margin: 0 }}>{ex.burmese || ex.meaning_burmese}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );

  let motionProps = {};
  if (isActive) {
    if (shuffleState) {
      motionProps = {
        initial: { opacity: 0, scale: 0.95 },
        animate: { opacity: 0, scale: 0.95 },
        style: { zIndex: 10, pointerEvents: 'none' }
      };
    } else {
      motionProps = {
        custom: exitData,
        variants: {
          enter: { scale: reducedMotion ? 1 : 0.95, opacity: 0.4 },
          center: { x: 0, scale: 1, opacity: 1, zIndex: 10, transition: { duration: reducedMotion ? 0 : 0.4, ease: "easeOut" } },
          exit: ({ direction, velocity, duration }) => {
            const calculatedDuration = duration != null
              ? duration
              : calculateExitDuration(velocity, reducedMotion);
            return {
              x: reducedMotion ? 0 : (direction === 'right' ? window.innerWidth + 100 : -window.innerWidth - 100),
              opacity: 1,
              scale: 1,
              zIndex: 20,
              transition: { duration: calculatedDuration, ease: "easeOut" }
            };
          }
        },
        initial: "enter",
        animate: "center",
        exit: "exit",
        style: {
          x, rotate, zIndex: 10,
          boxShadow: '0 4px 16px rgba(3, 105, 161, 0.1)',
          cursor: 'grab'
        },
        drag: !locked && !scrollOnly ? "x" : false,
        dragControls,
        dragConstraints: { left: 0, right: 0 },
        dragElastic: 0.7,
        onDragStart: () => {
          isDraggingRef.current = true;
        },
        onDrag: (_event, info) => {
          isDraggingRef.current = true;
          if (onGestureDiagnostic) lastDragInfoRef.current = info;
        },
        onDragEnd: handleDragEnd,
        whileTap: { cursor: 'grabbing' }
      };
    }
  } else if (isRight) {
    motionProps = {
      initial: { scale: 0.95, opacity: 0 },
      animate: { opacity: nextOpacity, scale: nextScale },
      transition: { duration: reducedMotion ? 0 : 0.4, ease: "easeOut" },
      style: {
        x: 0,
        zIndex: 1, pointerEvents: 'none'
      }
    };
  }

  const handleCardClick = (e) => {
    const now = performance.now();
    const wasRecentDrag = isDraggingRef.current || (now - dragEndTimeRef.current < 150);
    let movedDistance = 0;
    if (pointerStartRef.current && e.clientX != null && e.clientX !== 0 && pointerStartRef.current.x != null) {
      movedDistance = Math.hypot(e.clientX - pointerStartRef.current.x, e.clientY - pointerStartRef.current.y);
    }
    if (suppressTouchClickRef.current || wasRecentDrag || movedDistance > 6) {
      return;
    }
    if (now - lastFlipTimeRef.current < 100) {
      return;
    }
    if (isActive && !locked) {
      lastFlipTimeRef.current = now;
      setFlipped(!flipped);
      if (!hasFlippedOnce) setHasFlippedOnce(true);
    }
  };

  const handleKeyDown = (e) => {
    // Only handle activation targeted directly at the card container itself,
    // not events bubbling from interactive child controls (e.g. bookmark, audio buttons).
    if (e.target !== e.currentTarget) {
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && isActive && !locked) {
      e.preventDefault();
      const now = performance.now();
      if (now - lastFlipTimeRef.current < 100) return;
      lastFlipTimeRef.current = now;
      setFlipped(!flipped);
      if (!hasFlippedOnce) setHasFlippedOnce(true);
    }
  };

  return (
    <motion.div
      ref={cardRef}
      className={`swipe-card${isActive ? ' swipe-card--active' : ''}`}
      {...motionProps}
      style={{
        position: 'absolute',
        width: '75%',
        maxWidth: '340px',
        maxHeight: '70vh',
        aspectRatio: '2/3',
        left: 0, right: 0, top: 0, bottom: 0, margin: 'auto',
        borderRadius: '20px',
        perspective: flatReveal ? 'none' : '1000px',
        ...motionProps.style
      }}
      onPointerDown={(e) => {
        if (e.isPrimary !== false) suppressTouchClickRef.current = false;
        // Keep the pointer on the non-rotating card throughout a flip, even
        // when the original face moves away or becomes inert underneath it.
        if (!scrollOnly && e.pointerType === 'touch' && e.isPrimary !== false) {
          try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* Pointer already ended. */ }
        }
        lastDragInfoRef.current = null;
        pointerStartRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
        isDraggingRef.current = false;
        isCancelledRef.current = false;
      }}
      onPointerCancel={(e) => {
        reportGesture('cancelled', e);
        suppressTouchClickRef.current = true;
        isCancelledRef.current = true;
        pointerStartRef.current = null;
        isDraggingRef.current = false;
        dragEndTimeRef.current = performance.now();
      }}
      onTouchCancel={(e) => {
        reportGesture('cancelled', e);
        suppressTouchClickRef.current = true;
        isCancelledRef.current = true;
        pointerStartRef.current = null;
        isDraggingRef.current = false;
        dragEndTimeRef.current = performance.now();
      }}
      onClick={handleCardClick}
      onKeyDown={handleKeyDown}
      onAnimationComplete={(definition) => {
        if (!isPresent && definition === 'exit') {
          safeToRemove?.();
        }
      }}
      tabIndex={isActive ? 0 : -1}
      role="button"
      data-press="off"
      aria-label={flipped ? 'Flashcard, showing back face. Tap to flip to front.' : 'Flashcard, showing front face. Tap to reveal answer.'}
    >
      {isActive && !shuffleState && <CardGlow review={reviewGlow} learned={learnedGlow} />}
      <motion.div
        initial={false}
        animate={flatReveal ? undefined : { rotateY: flipped ? 180 : 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.4, ease: "easeInOut" }}
        style={{
          width: '100%', height: '100%', position: 'relative',
          transform: flatReveal ? 'none' : undefined,
          transformStyle: flatReveal ? 'flat' : 'preserve-3d',
          WebkitTransformStyle: flatReveal ? 'flat' : 'preserve-3d'
        }}
      >
        {frontContent}
        {backContent}
      </motion.div>
    </motion.div>
  );
};

/* Fisher–Yates shuffle */
const shuffleCards = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

function snapshotLearnSession(allCards, { isTrialGuest, isGuest = isTrialGuest, cardOrder, cardsPerSession, fromKey = null }) {
  const GUEST_TRIAL_SIZE = 30;
  const learnedWords = (() => {
    try { return db.get('learned_words'); } catch { return []; }
  })();
  const studiedKeys = buildStudiedKeySet(learnedWords);

  // Picked from the Browse Words table: begin at that word and keep every
  // word after it in list order, swiped before or not, because choosing a
  // starting point is a deliberate override. Guests stay inside their trial.
  if (fromKey) {
    const pool = isTrialGuest ? allCards.slice(0, Math.min(allCards.length, GUEST_TRIAL_SIZE)) : allCards;
    const start = pool.findIndex((card) => studyWordKey(card) === fromKey);
    if (start >= 0) {
      const deck = pool.slice(start);
      return {
        cards: isGuest ? deck.slice(0, cardsPerSession) : deck,
        totalActive: pool.length,
        totalCourseActive: allCards.length,
        totalStudied: 0,
        allStudied: false,
        allTrialStudied: false,
        trialSize: isTrialGuest ? pool.length : 0,
      };
    }
    // Word not in this pool (a guest tapping past the trial): fall through to
    // the normal session rather than showing an empty deck.
  }
  return buildNormalSessionCards(allCards, studiedKeys, {
    shuffle: cardOrder === 'shuffle',
    // Signed in, a session is the whole level: keep swiping until you stop.
    // Guests still get fixed-size sittings inside their free trial.
    sessionSize: isGuest ? cardsPerSession : Number.POSITIVE_INFINITY,
    isGuest: isTrialGuest,
    guestTrialSize: GUEST_TRIAL_SIZE,
  });
}

export default function SwipeSession({ isReview = false, isSaved = false, isPhrases = false }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const levelId = searchParams.get('level');
  // Set by tapping a row in the Browse Words table: start swiping there.
  const fromKey = searchParams.get('from');
  const gestureDebug = searchParams.get('gestureDebug') === '1';
  const [gestureDiagnostic, setGestureDiagnostic] = useState(null);
  const [scrollDiagnostic, setScrollDiagnostic] = useState(null);
  const scrollOnly = gestureDebug && searchParams.get('gestureScrollOnly') === '1';
  const flatReveal = searchParams.get('gestureFlatReveal') === '1';
  const activeCourse = useCourse();
  const { prefs, setPref } = usePreferences();
  const reducedMotion = useReducedMotion();

  const targetLevel = levelId || activeCourse.levels[0]?.id;
  const resolvedCourseId = resolvePublishedCourseId(activeCourse.id, targetLevel);
  const course = (resolvedCourseId === 'ja-n5' && activeCourse.id !== 'ja')
    ? getCourse('ja')
    : ((resolvedCourseId?.startsWith('zh-') && activeCourse.id !== 'zh') ? getCourse('zh') : activeCourse);
  const publishedCourse = usePublishedCourse(targetLevel);
  const isPublishedSession = !isReview && !isSaved && !isPhrases && publishedCourse.enabled && publishedCourse.isInScope;
  const isNormalLearn = !isReview && !isSaved && !isPhrases;

  // resolvedCourseId already computed above
  const isHsk1 = resolvedCourseId === 'zh-hsk1';
  const isJaN5 = resolvedCourseId === 'ja-n5';
  const isAvailableCurriculum = Boolean(resolvedCourseId);
  // Only HSK 1 and N5 have built-in starter cards for when published content is off.
  const starterLevelId = (isHsk1 || isJaN5) ? (course.levels[0]?.id || levelId) : levelId;
  const isTrialApplicable = isNormalLearn && isAvailableCurriculum;

  const isLevelSpecified = Boolean(levelId);
  const isUnavailableLevel = (isNormalLearn || isPhrases) && (
    (isLevelSpecified && !resolvePublishedCourseId(course.id, levelId)) ||
    (isPhrases && isLevelSpecified && phraseCards(course, levelId).length === 0)
  );

  const auth = useContext(AuthContext);
  const isConfirmedGuest = auth
    ? (auth.isGuest && !auth.loading && !auth.isTransitioning)
    : (storageOwner.getOwner() === null);
  const isTrialGuest = isTrialApplicable && isConfirmedGuest;

  const [cards, setCards] = useState(() => {
    if (isUnavailableLevel) return [];
    if (isPublishedSession) {
      if (publishedCourse.isLoaded) {
        const result = snapshotLearnSession(publishedCourse.items, {
          isTrialGuest,
          isGuest: isConfirmedGuest,
          fromKey,
          cardOrder: prefs.cardOrder,
          cardsPerSession: prefs.cardsPerSession,
        });
        return result.cards;
      }
      return [];
    }
    if (isNormalLearn) {
      const allCards = readSessionCards(db, { mode: 'learn', levelId: starterLevelId });
      const result = snapshotLearnSession(allCards, {
        isTrialGuest,
        isGuest: isConfirmedGuest,
        fromKey,
        cardOrder: prefs.cardOrder,
        cardsPerSession: prefs.cardsPerSession,
      });
      return result.cards;
    }
    const allCards = isPhrases ? phraseCards(course, levelId) : readSessionCards(db, { mode: isReview ? 'review' : isSaved ? 'saved' : 'learn', levelId });
    if (isReview || isSaved) return allCards;
    return (prefs.cardOrder === 'shuffle' ? shuffleCards(allCards) : allCards).slice(0, prefs.cardsPerSession);
  });

  const [completionState, setCompletionState] = useState(() => {
    if (isUnavailableLevel) return { kind: 'none', trialSize: 0 };
    if (isPublishedSession && publishedCourse.isLoaded) {
      const result = snapshotLearnSession(publishedCourse.items, {
        isTrialGuest,
        isGuest: isConfirmedGuest,
        fromKey,
        cardOrder: prefs.cardOrder,
        cardsPerSession: prefs.cardsPerSession,
      });
      if (result.allStudied) {
        return {
          kind: result.allTrialStudied ? 'trial-done' : 'all-studied',
          trialSize: result.trialSize,
        };
      }
    } else if (isNormalLearn && !isPublishedSession) {
      const allCards = readSessionCards(db, { mode: 'learn', levelId: starterLevelId });
      if (allCards.length > 0) {
        const result = snapshotLearnSession(allCards, {
          isTrialGuest,
          isGuest: isConfirmedGuest,
          fromKey,
          cardOrder: prefs.cardOrder,
          cardsPerSession: prefs.cardsPerSession,
        });
        if (result.allStudied) {
          return {
            kind: result.allTrialStudied ? 'trial-done' : 'all-studied',
            trialSize: result.trialSize,
          };
        }
      }
    }
    return { kind: 'none', trialSize: 0 };
  });

  const initializedRef = useRef(isPublishedSession && publishedCourse.isLoaded);
  useEffect(() => {
    if (!isPublishedSession || isUnavailableLevel) return;
    if (publishedCourse.isLoaded && !initializedRef.current) {
      initializedRef.current = true;
      const result = snapshotLearnSession(publishedCourse.items, {
        isTrialGuest,
        isGuest: isConfirmedGuest,
        fromKey,
        cardOrder: prefs.cardOrder,
        cardsPerSession: prefs.cardsPerSession,
      });
      setCards(result.cards);
      if (result.allStudied) {
        setCompletionState({
          kind: result.allTrialStudied ? 'trial-done' : 'all-studied',
          trialSize: result.trialSize,
        });
      }
    }
  }, [isPublishedSession, isUnavailableLevel, publishedCourse.isLoaded, publishedCourse.items, isTrialGuest, isConfirmedGuest, fromKey, prefs.cardOrder, prefs.cardsPerSession]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [hasFlippedOnce, setHasFlippedOnce] = useState(false);
  const [exitData, setExitData] = useState({ direction: 'right' });
  const [shuffleState, setShuffleState] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const actionLocked = useRef(false);
  const partialFailureCardRef = useRef(null);
  const dragOffset = useMotionValue(0);

  const [savedWords, setSavedWords] = useState(() => {
    try { return db.get('saved_words'); } catch { return null; }
  });

  const [bookmarkFeedback, setBookmarkFeedback] = useState(() => {
    try {
      db.get('saved_words');
      return null;
    } catch {
      return 'Unable to load bookmark state.';
    }
  });

  useEffect(() => {
    const unsub = storageOwner.subscribeChange(() => {
      try {
        setSavedWords(db.get('saved_words'));
        setBookmarkFeedback(prev => (prev === 'Unable to load bookmark state.' ? null : prev));
      } catch {
        setSavedWords(null);
        setBookmarkFeedback('Unable to load bookmark state.');
      }
    });
    return () => unsub?.();
  }, []);

  const sessionStatsRef = useRef({ studied: 0, learned: 0, review: 0 });

  // Auto-play audio on front card reveal
  useEffect(() => {
    const card = cards[currentIndex];
    if (card && prefs.autoPlayAudio) {
      playWordAudio(card, { speakFn: speak });
    }
  }, [cards, currentIndex, prefs.autoPlayAudio]);

  const backTo = isPhrases
    ? '/flashcards'
    : isSaved
      ? '/saved'
      : isReview
        ? '/learn/review'
        : (targetLevel ? `/learn/level/${encodeURIComponent(targetLevel)}` : '/learn');

  const handleToggleSave = (card) => {
    if (!card) return;
    const isRemoving = Boolean(findSavedWord(savedWords, card));
    try {
      const existing = findSavedWord(savedWords, card);
      if (existing) {
        db.remove('saved_words', existing.id);
      } else {
        const newRec = buildSavedWordRecord(card);
        db.insert('saved_words', newRec);
      }
      setSavedWords(db.get('saved_words'));
      setBookmarkFeedback(null);
    } catch {
      const action = isRemoving ? 'unsave' : 'save';
      setBookmarkFeedback(`Unable to ${action} word. Try again.`);
      try {
        setSavedWords(db.get('saved_words'));
      } catch {
        setSavedWords(null);
      }
    }
  };

  const triggerSwipe = (direction, swipedCard = null, velocity = 0) => {
    if (actionLocked.current || advancing) return false;
    actionLocked.current = true;

    let targetCard = swipedCard;
    let targetVelocity = velocity;
    if (typeof swipedCard === 'number') {
      targetVelocity = swipedCard;
      targetCard = velocity && typeof velocity === 'object' ? velocity : null;
    }

    const activeCard = targetCard || cards[currentIndex];
    if (!activeCard) {
      actionLocked.current = false;
      return false;
    }

    if (!isPhrases) {
      const activeCardKey = activeCard.id || wordOf(activeCard);
      const progressAlreadyPersisted = Boolean(
        partialFailureCardRef.current &&
        partialFailureCardRef.current.cardId === activeCardKey &&
        partialFailureCardRef.current.direction === direction &&
        partialFailureCardRef.current.progressPersisted === true
      );
      try {
        recordWordAction(db, {
          card: activeCard,
          direction,
          levelId: targetLevel || activeCard.level || cards[0]?.level || course.levels[0]?.id,
          progressAlreadyPersisted,
        });
        partialFailureCardRef.current = null;
      } catch (err) {
        partialFailureCardRef.current = {
          cardId: activeCardKey,
          direction,
          progressPersisted: progressAlreadyPersisted || Boolean(err && err.progressPersisted === true),
        };
        actionLocked.current = false;
        setBookmarkFeedback('Unable to save progress. Try again.');
        return false;
      }
    }

    sessionStatsRef.current.studied += 1;
    if (direction === 'right') {
      sessionStatsRef.current.learned += 1;
    } else {
      sessionStatsRef.current.review += 1;
    }

    const calculatedDuration = calculateExitDuration(targetVelocity, reducedMotion);
    const durationMs = Math.round(calculatedDuration * 1000);

    setAdvancing(true);
    setExitData({ direction, velocity: targetVelocity, duration: calculatedDuration });
    setFlipped(false);
    setHasFlippedOnce(false);

    if (currentIndex < cards.length - 1) {
      setCurrentIndex(curr => curr + 1);
      animate(dragOffset, 0, { duration: calculatedDuration, ease: "easeOut" });
      setTimeout(() => {
        actionLocked.current = false;
        setAdvancing(false);
      }, durationMs);
    } else {
      if (!isPhrases) {
        trackEvent('study:session_complete', {
          courseId: course.id,
          levelId: targetLevel,
          mode: isReview ? 'review' : isSaved ? 'saved' : 'learn',
          cardCount: cards.length,
        });
      }
      setTimeout(() => {
        actionLocked.current = false;
        setAdvancing(false);
        navigate(backTo);
      }, durationMs);
    }
    return true;
  };

  const handleShuffle = () => {
    if (actionLocked.current || cards.length - currentIndex <= 1) return;
    partialFailureCardRef.current = null;
    actionLocked.current = true;
    setShuffleState(true);
    if (!reducedMotion && navigator.vibrate) navigator.vibrate(50);

    setTimeout(() => {
      setCards(prev => [...prev.slice(0, currentIndex), ...shuffleCards(prev.slice(currentIndex))]);
      setFlipped(false);
      setHasFlippedOnce(false);
      dragOffset.set(0);
      setShuffleState(false);
      actionLocked.current = false;
    }, reducedMotion ? 0 : 450);
  };

  if (isUnavailableLevel) {
    const matchedLevel =
      course.levels.find((l) => l.id === levelId) ||
      course.levels.find((l) => String(l.num) === String(levelId).replace(/\D/g, ''));
    const levelName = matchedLevel?.name || (levelId ? String(levelId).toUpperCase() : 'Level');
    const returnTarget = isPhrases ? '/flashcards' : '/learn';
    const returnLabel = isPhrases ? 'Back to phrases' : 'Back to courses';

    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', alignItems: 'center', justifyContent: 'center', textAlign: 'center', backgroundColor: 'var(--color-page-bg)' }}>
        <div style={{
          display: 'inline-block',
          padding: '6px 16px',
          borderRadius: '999px',
          backgroundColor: 'var(--color-ghost-blue)',
          color: 'var(--color-primary-blue)',
          fontSize: '0.8125rem',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.5px',
          marginBottom: '16px'
        }}>
          Coming soon
        </div>
        <h2 style={{ color: 'var(--color-text-navy)', marginBottom: '8px', fontSize: '1.75rem', fontWeight: 800 }}>
          {levelName}
        </h2>
        <p style={{ color: 'var(--color-secondary-blue)', maxWidth: '360px', marginBottom: '24px', fontSize: '0.9375rem', lineHeight: 1.5 }}>
          Curriculum coming soon. This level is in preparation and will be available in an upcoming release.
        </p>
        <button
          type="button"
          onClick={() => safeNavigateBack(navigate, returnTarget)}
          className="btn-primary"
          style={{ padding: '14px 28px', border: 'none', cursor: 'pointer', borderRadius: '16px', fontWeight: 700 }}
        >
          {returnLabel}
        </button>
      </div>
    );
  }

  if (isPublishedSession && publishedCourse.isLoading) {
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
        <h2 style={{ color: 'var(--color-text-navy)', marginBottom: '8px' }}>Loading flashcards...</h2>
        <p style={{ color: 'var(--color-secondary-blue)' }}>Preparing course content</p>
      </div>
    );
  }

  if (isPublishedSession && publishedCourse.isError) {
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <h2 style={{ color: '#EF4444', marginBottom: '8px' }}>Unable to load flashcards</h2>
        <p style={{ color: 'var(--color-secondary-blue)', marginBottom: '24px' }}>{publishedCourse.error?.message || 'Failed to load course content.'}</p>
        <div style={{ display: 'flex', gap: '12px' }}>
          <button onClick={publishedCourse.retry} className="btn-primary" style={{ padding: '12px 24px' }}>Retry</button>
          <button onClick={() => navigate(backTo)} className="btn-secondary" style={{ padding: '12px 24px' }}>Back</button>
        </div>
      </div>
    );
  }

  if (isNormalLearn && completionState.kind === 'trial-done') {
    const returnTo = encodeURIComponent(`/learn/level/${encodeURIComponent(isHsk1 ? 'HSK1' : (isJaN5 ? 'N5' : targetLevel))}`);
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div style={{ width: '56px', height: '56px', borderRadius: '16px', backgroundColor: '#ECFDF5', color: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
          <Check size={28} strokeWidth={3} />
        </div>
        <h2 style={{ color: 'var(--color-text-navy)', marginBottom: '8px' }}>Free trial complete</h2>
        <p style={{ color: 'var(--color-secondary-blue)', maxWidth: '340px', marginBottom: '24px' }}>
          You've studied all {completionState.trialSize} free trial words. Sign in to unlock the full course and save your progress.
        </p>
        <a href={`/login?returnTo=${returnTo}`} className="btn-primary" style={{ padding: '14px 28px', textDecoration: 'none', display: 'inline-block', marginBottom: '12px' }}>Sign in to continue</a>
        <button onClick={() => navigate(backTo)} className="btn-secondary" style={{ padding: '12px 24px' }}>Back to course</button>
      </div>
    );
  }

  if (isNormalLearn && completionState.kind === 'all-studied') {
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <div style={{ width: '56px', height: '56px', borderRadius: '16px', backgroundColor: '#ECFDF5', color: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
          <Check size={28} strokeWidth={3} />
        </div>
        <h2 style={{ color: 'var(--color-text-navy)', marginBottom: '8px' }}>All words studied</h2>
        <p style={{ color: 'var(--color-secondary-blue)', maxWidth: '340px', marginBottom: '24px' }}>
          You've worked through every word in this level! New words will appear when the course is updated.
        </p>
        <button onClick={() => navigate('/learn/review')} className="btn-primary" style={{ padding: '14px 28px', marginBottom: '12px' }}>Go to Review</button>
        <button onClick={() => navigate(backTo)} className="btn-secondary" style={{ padding: '12px 24px' }}>Back to course</button>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', backgroundColor: 'var(--color-page-bg)', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
        <h2 style={{ color: 'var(--color-text-navy)', marginBottom: '8px' }}>{isReview ? 'All caught up!' : isSaved ? 'No saved words yet' : 'No cards yet'}</h2>
        <p style={{ color: 'var(--color-secondary-blue)', maxWidth: '300px' }}>
          {isReview ? 'You have no cards to review right now.' : isSaved ? 'Bookmark words during study sessions or in the dictionary to study them here.' : 'Choose a course to start learning.'}
        </p>
        <button onClick={() => safeNavigateBack(navigate, backTo)} style={{ marginTop: '24px', padding: '12px 24px', backgroundColor: 'var(--color-primary-blue)', color: '#FFF', borderRadius: '12px', border: 'none', fontWeight: 'bold', cursor: 'pointer' }}>Go Back</button>
      </div>
    );
  }

  const visibleCards = cards.slice(currentIndex, currentIndex + 2);
  const locked = advancing || shuffleState;

  return (
    <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', backgroundColor: 'var(--color-page-bg)', maxWidth: '500px', margin: '0 auto', position: 'relative' }}>

      {gestureDebug && (
        <output
          data-testid="swipe-diagnostic"
          aria-label="Swipe diagnostic"
          style={{ position: 'fixed', top: '8px', left: '8px', right: '8px', zIndex: 10000,
            maxWidth: '440px', margin: '0 auto', padding: '8px', borderRadius: '8px',
            background: '#0C4A6E', color: '#FFFFFF', font: '12px/1.5 monospace',
            pointerEvents: 'none', overflowWrap: 'anywhere' }}
        >
          <strong>Swipe diagnostic — local screen only</strong><br />
          {scrollOnly && <><strong>SCROLL ONLY — horizontal drag disabled</strong><br /></>}
          {gestureDiagnostic ? <>
            {gestureDiagnostic.reason} | {gestureDiagnostic.face} | {gestureDiagnostic.event}<br />
            dx {gestureDiagnostic.dx}px / dy {gestureDiagnostic.dy}px | vx {gestureDiagnostic.vx}px/s<br />
            limit {gestureDiagnostic.threshold}px | viewport {gestureDiagnostic.viewport}px | card {gestureDiagnostic.cardWidth}px
          </> : 'Waiting for a swipe…'}
          {scrollDiagnostic && <><br /><span data-testid="scroll-diagnostic">
            axis {scrollDiagnostic.axis} | blocked {scrollDiagnostic.prevented} | cancel {scrollDiagnostic.pointerCancelled ? 'yes' : 'no'}<br />
            first dx/dy: {scrollDiagnostic.firstMoves || 'none'}<br />
            final {scrollDiagnostic.dx}/{scrollDiagnostic.dy} | scroll {scrollDiagnostic.scrollStart}→{scrollDiagnostic.scrollEnd}/{scrollDiagnostic.scrollLimit}<br />
            travel {scrollDiagnostic.scrollRange}px | scroll events {scrollDiagnostic.scrollEvents}
          </span></>}

        </output>
      )}

      {/* Top Header */}
      <header className="flex items-center justify-between" style={{ marginBottom: '32px', zIndex: 10 }}>
        <button
          onClick={() => safeNavigateBack(navigate, backTo)}
          style={{
            width: '40px', height: '40px', borderRadius: '50%',
            backgroundColor: '#FFFFFF', color: '#0369A1',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
            border: 'none', cursor: 'pointer'
          }}
          aria-label="Leave session"
        >
          <ChevronLeft size={24} strokeWidth={2.5} />
        </button>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', margin: '0 16px' }}>
          <h2 style={{ fontSize: '1.25rem', margin: '0 0 12px 0', textAlign: 'center', color: 'var(--color-text-navy)', fontWeight: 800 }}>
            {isReview ? 'Review Session' : isSaved ? 'Saved Words' : (cards[0]?.lesson_name ?? course.copy?.lessonName ?? 'Vocabulary')}
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%', maxWidth: '200px' }}>
            <ProgressBar current={currentIndex} total={cards.length} color="var(--color-sky-accent)" />
            <span style={{ fontSize: '0.875rem', fontWeight: 700, color: 'var(--color-primary-blue)' }}>
              {currentIndex}/{cards.length}
            </span>
          </div>
        </div>
        {prefs.showPinyin ? (
          <button
            type="button"
            onClick={() => setPref('showPinyinFront', prefs.showPinyinFront === false)}
            aria-pressed={prefs.showPinyinFront === false ? 'false' : 'true'}
            aria-label="Show pinyin on the front of the card"
            title={prefs.showPinyinFront === false ? 'Show pinyin on the card front' : 'Hide pinyin on the card front'}
            style={{
              width: '40px', height: '40px', borderRadius: '50%',
              backgroundColor: prefs.showPinyinFront === false ? '#E0F2FE' : '#FFFFFF',
              color: prefs.showPinyinFront === false ? '#0284C7' : '#0369A1',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(0,0,0,0.05)',
              border: 'none', cursor: 'pointer', transition: 'background-color 0.2s, color 0.2s'
            }}
          >
            {prefs.showPinyinFront === false
              ? <EyeOff size={22} strokeWidth={2.5} />
              : <Eye size={22} strokeWidth={2.5} />}
          </button>
        ) : (
          <div style={{ width: '40px' }}></div>
        )}
      </header>

      {bookmarkFeedback && (
        <div
          role="alert"
          className="swipe-session__notice"
          style={{
            backgroundColor: '#FEF2F2',
            color: '#EF4444',
            padding: '8px 16px',
            borderRadius: '12px',
            fontSize: '0.85rem',
            fontWeight: 600,
            marginBottom: '16px',
            textAlign: 'center',
            zIndex: 10
          }}
        >
          {bookmarkFeedback}
        </div>
      )}

      {/* Main Flashcard Stage */}
      <div style={{ flex: 1, position: 'relative', width: '100%', marginBottom: '24px' }}>
        {shuffleState && <ShuffleDeck />}

        <AnimatePresence custom={exitData}>
          {!shuffleState && visibleCards.map((card) => {
            const isTop = card.id === cards[currentIndex]?.id;
            const isRight = card.id === cards[currentIndex + 1]?.id;

            return (
              <Flashcard
                key={card.card_id || card.id}
                card={card}
                isActive={isTop}
                isRight={isRight}
                flipped={isTop ? flipped : false}
                setFlipped={setFlipped}
                hasFlippedOnce={isTop ? hasFlippedOnce : false}
                setHasFlippedOnce={setHasFlippedOnce}
                onSwipe={triggerSwipe}
                exitData={exitData}
                shuffleState={shuffleState}
                dragOffset={dragOffset}
                reducedMotion={reducedMotion}
                locked={locked}
                isPhrases={isPhrases}
                isSaved={!isPhrases ? (savedWords === null ? null : Boolean(findSavedWord(savedWords, card))) : false}
                onToggleSave={handleToggleSave}
                onGestureDiagnostic={gestureDebug && isTop ? setGestureDiagnostic : undefined}
                onScrollDiagnostic={gestureDebug && isTop ? setScrollDiagnostic : undefined}
                scrollOnly={scrollOnly}
                flatReveal={flatReveal}
              />
            );
          })}
        </AnimatePresence>
      </div>

      {/* Bottom Action Controls */}
      <div className="flex justify-between items-start" style={{ padding: '0 24px 24px 24px', zIndex: 10, maxWidth: '400px', margin: '0 auto', width: '100%' }}>

        {/* Left Button (Review) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            className="swipe-action--review"
            onClick={() => triggerSwipe('left', cards[currentIndex])}
            disabled={locked}
            aria-label="Review this word later"
            style={{
              width: '64px', height: '64px', borderRadius: '50%',
              backgroundColor: '#FFFFFF', color: '#EF4444',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 8px 24px rgba(239, 68, 68, 0.15), 0 2px 8px rgba(239, 68, 68, 0.05)',
              border: 'none', cursor: locked ? 'default' : 'pointer', transition: 'transform 0.1s'
            }}
            onMouseDown={(e) => { if (!locked) e.currentTarget.style.transform = 'scale(0.92)'; }}
            onMouseUp={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
          >
            <X size={28} strokeWidth={3} />
          </button>
          <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--color-text-navy)' }}>Review</span>
        </div>

        {/* Center Button (Shuffle) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
          <motion.button
            type="button"
            className="swipe-action--shuffle"
            onClick={handleShuffle}
            disabled={locked || cards.length - currentIndex <= 1}
            animate={shuffleState ? { backgroundColor: ['#FFFFFF', '#E0F2FE', '#FFFFFF'] } : {}}
            transition={{ duration: 0.15, times: [0, 0.5, 1] }}
            aria-label="Shuffle remaining cards"
            style={{
              padding: '12px 24px', borderRadius: '16px',
              backgroundColor: '#FFFFFF', color: '#0C4A6E',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              border: '0.5px solid #BAE6FD',
              cursor: (locked || cards.length - currentIndex <= 1) ? 'default' : 'pointer',
              opacity: (locked || cards.length - currentIndex <= 1) ? 0.8 : 1,
              boxShadow: '0 2px 8px rgba(12, 74, 110, 0.05)'
            }}
          >
            <motion.div
              animate={shuffleState ? { rotate: 180 } : { rotate: 0 }}
              transition={{ duration: 0.4, ease: "easeInOut" }}
            >
              <Shuffle size={18} strokeWidth={2.5} color="#0369A1" />
            </motion.div>
            <span style={{ fontSize: '14px', fontWeight: 600 }}>Shuffle</span>
          </motion.button>
        </div>

        {/* Right Button (Learned) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            className="swipe-action--learned"
            onClick={() => triggerSwipe('right', cards[currentIndex])}
            disabled={locked}
            aria-label="Mark this word learned"
            style={{
              width: '64px', height: '64px', borderRadius: '50%',
              backgroundColor: '#FFFFFF', color: '#22C55E',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 8px 24px rgba(34, 197, 94, 0.15), 0 2px 8px rgba(34, 197, 94, 0.05)',
              border: 'none', cursor: locked ? 'default' : 'pointer', transition: 'transform 0.1s'
            }}
            onMouseDown={(e) => { if (!locked) e.currentTarget.style.transform = 'scale(0.92)'; }}
            onMouseUp={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
          >
            <Check size={32} strokeWidth={3} />
          </button>
          <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--color-text-navy)' }}>Learned</span>
        </div>

      </div>

    </div>
  );
}
