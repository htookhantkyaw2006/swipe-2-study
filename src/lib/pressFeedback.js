// Tap feedback for the whole app: anything tappable shrinks slightly while
// pressed and springs back on release, like a native app.
//
// One document listener covers every screen, including cards that are plain
// elements with a click handler (found by their pointer cursor). It animates
// the CSS `scale` property, which combines with any `transform` an element
// already has, and never touches inline styles or transitions.
//
// Opt an element out with data-press="off" (e.g. the draggable swipe card).

const INTERACTIVE = [
  'button', 'a[href]', 'summary', 'label[for]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="switch"]',
  '[role="checkbox"]', '[role="radio"]', '[role="menuitem"]', '[role="option"]',
].join(',');
const TEXT_ENTRY = 'input, textarea, select';

const MIN_PRESS_MS = 90;      // keep quick taps visible
const MOVE_CANCEL_PX = 10;    // moving further means scrolling or dragging
const MAX_VIEWPORT_SHARE = 0.45; // never shrink huge containers

function isPointerCursor(el) {
  return getComputedStyle(el).cursor === 'pointer';
}

// The cursor is inherited, so climb to the element that actually set it.
function climbPointerChain(el) {
  let top = el;
  let parent = top.parentElement;
  while (parent && parent !== document.body && isPointerCursor(parent)) {
    if (parent.matches(INTERACTIVE)) return parent;
    top = parent;
    parent = top.parentElement;
  }
  return top;
}

function findPressable(target) {
  let el = target instanceof Element ? target : target?.parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.matches(TEXT_ENTRY) || el.isContentEditable) return null;
    if (el.matches(INTERACTIVE)) return el;
    if (isPointerCursor(el)) return climbPointerChain(el);
    el = el.parentElement;
  }
  return null;
}

function canPress(el) {
  if (!el || el.dataset.press === 'off') return false;
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  return rect.width * rect.height <= window.innerWidth * window.innerHeight * MAX_VIEWPORT_SHARE;
}

// Bigger elements need less shrink to read as "pressed".
function pressedScale(rect) {
  if (rect.width > 240) return 0.98;
  if (rect.width > 120) return 0.97;
  return 0.94;
}

export function installPressFeedback() {
  if (typeof document === 'undefined' || typeof Element === 'undefined' || !Element.prototype.animate) return () => {};
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let active = null;

  const release = () => {
    if (!active) return;
    const { el, anim, start } = active;
    active = null;
    const springBack = () => {
      const current = getComputedStyle(el).scale;
      anim.cancel();
      if (!el.isConnected) return;
      el.animate(
        [{ scale: current && current !== 'none' ? current : '1' }, { scale: '1' }],
        { duration: 280, easing: 'cubic-bezier(0.3, 1.5, 0.5, 1)' }
      );
    };
    const wait = MIN_PRESS_MS - (performance.now() - start);
    if (wait > 0) setTimeout(springBack, wait);
    else springBack();
  };

  const press = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (reduceMotion?.matches) return;
    release();
    const el = findPressable(event.target);
    if (!canPress(el)) return;
    const anim = el.animate(
      [{ scale: '1' }, { scale: String(pressedScale(el.getBoundingClientRect())) }],
      { duration: 110, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }
    );
    active = { el, anim, start: performance.now(), x: event.clientX, y: event.clientY };
  };

  const move = (event) => {
    if (active && Math.hypot(event.clientX - active.x, event.clientY - active.y) > MOVE_CANCEL_PX) release();
  };

  document.addEventListener('pointerdown', press, { capture: true, passive: true });
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerup', release, { passive: true });
  window.addEventListener('pointercancel', release, { passive: true });
  window.addEventListener('dragstart', release, { passive: true });
  window.addEventListener('blur', release);

  return () => {
    document.removeEventListener('pointerdown', press, { capture: true });
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    window.removeEventListener('dragstart', release);
    window.removeEventListener('blur', release);
  };
}
