import { Outlet, useLocation } from 'react-router-dom';
import { useEffect, useLayoutEffect, useRef, useState, Suspense } from 'react';
import BottomNav from './BottomNav';
import { useGuestImport } from '../lib/useGuestImport';
import GuestImportNotice from './GuestImportNotice';
import { RouteErrorBoundary, RouteLoadingFallback } from './RouteErrorBoundary';

export default function Layout() {
  const location = useLocation();
  const mainRef = useRef(null);
  const isSessionActive = location.pathname.endsWith('/session');
  const { learningVersion } = useGuestImport();
  const [renderVersion, setRenderVersion] = useState(learningVersion);

  useLayoutEffect(() => {
    // A save can finish after browser Back enters a study session. Refresh its
    // lists on exit, without replacing the session's in-memory deck mid-study.
    if (!isSessionActive) setRenderVersion(learningVersion);
  }, [isSessionActive, learningVersion]);

  // Track scroll position. Scroll events fire many times a second, so the
  // latest position is kept in memory and written to storage at most every 200ms.
  const pendingScrollRef = useRef(null);
  const scrollSaveTimerRef = useRef(null);

  const flushScrollPosition = () => {
    clearTimeout(scrollSaveTimerRef.current);
    scrollSaveTimerRef.current = null;
    const pending = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (!pending) return;
    try {
      const cache = JSON.parse(sessionStorage.getItem('scrollCache') || '{}');
      cache[pending.path] = pending.top;
      sessionStorage.setItem('scrollCache', JSON.stringify(cache));
    } catch {}
  };

  const handleScroll = () => {
    if (!mainRef.current) return;
    pendingScrollRef.current = { path: location.pathname, top: mainRef.current.scrollTop };
    if (!scrollSaveTimerRef.current) {
      scrollSaveTimerRef.current = setTimeout(flushScrollPosition, 200);
    }
  };

  // Save the last position when leaving the layout (e.g. going to Login).
  useEffect(() => flushScrollPosition, []);

  // Page transition: the new page fades in and rises slightly. Uses the Web
  // Animations API so nothing re-renders; with reduced motion it only fades.
  // The wrapper is display: contents (no box, so pages still size against
  // <main>), so the page's own top-level elements are animated.
  const viewRef = useRef(null);
  const animatedPathRef = useRef(location.pathname);
  useLayoutEffect(() => {
    if (animatedPathRef.current === location.pathname) return undefined;
    animatedPathRef.current = location.pathname;
    const pages = viewRef.current ? [...viewRef.current.children].filter(el => el.animate) : [];
    if (pages.length === 0) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const keyframes = reduce
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }];
    const anims = pages.map(el => el.animate(keyframes, { duration: reduce ? 150 : 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }));
    return () => anims.forEach(anim => anim.cancel());
  }, [location.pathname]);

  // Restore scroll position when route changes (synchronously before paint to prevent flicker)
  useLayoutEffect(() => {
    // Write the previous page's last position first, in case its save is still pending.
    flushScrollPosition();
    if (mainRef.current) {
      try {
        const cache = JSON.parse(sessionStorage.getItem('scrollCache') || '{}');
        const savedPos = cache[location.pathname] || 0;
        mainRef.current.scrollTo(0, savedPos);
      } catch {}
    }
  }, [location.pathname]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100%' }}>
      <main
        id="main-content"
        ref={mainRef}
        onScroll={handleScroll}
        className="slim-scrollbar"
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          paddingBottom: isSessionActive ? '0' : '100px'
        }}
      >
        {!isSessionActive && <GuestImportNotice />}
        <div ref={viewRef} style={{ display: 'contents' }}>
          <RouteErrorBoundary>
            <Suspense fallback={<RouteLoadingFallback />}>
              <Outlet key={renderVersion} />
            </Suspense>
          </RouteErrorBoundary>
        </div>
      </main>
      {!isSessionActive && <BottomNav />}
    </div>
  );
}
