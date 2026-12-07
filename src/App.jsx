import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import { RouteErrorBoundary, RouteLoadingFallback } from './components/RouteErrorBoundary';
import Home from './pages/Home';

// Pages behind the bottom nav tabs and "Start swiping". They are preloaded
// in the background after the first screen shows, so tapping a tab never
// waits for a download.
const MAIN_PAGE_LOADERS = {
  learn: () => import('./pages/Learn'),
  library: () => import('./pages/Library'),
  flashcards: () => import('./pages/Flashcards'),
  profile: () => import('./pages/Profile'),
  swipeSession: () => import('./pages/Learn/SwipeSession'),
};

function preloadMainPages() {
  if (typeof navigator !== 'undefined' && navigator.connection?.saveData) return;
  for (const load of Object.values(MAIN_PAGE_LOADERS)) load().catch(() => {});
}

// Lazy-loaded route pages
const Learn = lazy(MAIN_PAGE_LOADERS.learn);
const Library = lazy(MAIN_PAGE_LOADERS.library);
const Flashcards = lazy(MAIN_PAGE_LOADERS.flashcards);
const PhrasesLevel = lazy(() => import('./pages/PhrasesLevel'));
const PhrasesSwipeSession = lazy(() => import('./pages/PhrasesSwipeSession'));
const Profile = lazy(MAIN_PAGE_LOADERS.profile);
const EditProfile = lazy(() => import('./pages/EditProfile'));
const Premium = lazy(() => import('./pages/Premium'));
const SettingsSubpage = lazy(() => import('./pages/SettingsSubpage'));
const SavedWords = lazy(() => import('./pages/SavedWords'));
const SwipeSession = lazy(MAIN_PAGE_LOADERS.swipeSession);
const Dictionary = lazy(() => import('./pages/Dictionary'));
const Notifications = lazy(() => import('./pages/Notifications'));
const StudyByInterest = lazy(() => import('./pages/StudyByInterest'));
const WritingPractice = lazy(() => import('./pages/WritingPractice'));
const LearnRadicals = lazy(() => import('./pages/LearnRadicals'));
const LearnKana = lazy(() => import('./pages/LearnKana'));
const LearnSounds = lazy(() => import('./pages/LearnSounds'));
const Login = lazy(() => import('./pages/Login'));
const Signup = lazy(() => import('./pages/Signup'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const AuthCallback = lazy(() => import('./pages/AuthCallback'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const About = lazy(() => import('./pages/About'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const Support = lazy(() => import('./pages/Support'));

import './App.css';

function App() {
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preloadMainPages, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(preloadMainPages, 1200);
    return () => clearTimeout(timer);
  }, []);

  return (
    <RouteErrorBoundary>
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          {/* Auth screens — no bottom nav */}
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/auth/callback" element={<AuthCallback />} />

          {/* Main app with bottom nav */}
          <Route path="/" element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="learn/*" element={<Learn />} />
            <Route path="library" element={<Library />} />
            <Route path="flashcards" element={<Flashcards />} />
            <Route path="flashcards/level/:levelId" element={<PhrasesLevel />} />
            <Route path="flashcards/session" element={<PhrasesSwipeSession />} />
            <Route path="saved" element={<SavedWords />} />
            <Route path="saved/session" element={<SwipeSession key="saved-session" isSaved />} />
            <Route path="dictionary" element={<Dictionary />} />
            <Route path="interest" element={<StudyByInterest />} />
            <Route path="writing" element={<WritingPractice />} />
            <Route path="radicals" element={<LearnRadicals />} />
            <Route path="kana" element={<LearnKana />} />
            <Route path="sounds" element={<LearnSounds />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="profile" element={<Profile />} />
            <Route path="profile/edit" element={<ProtectedRoute><EditProfile /></ProtectedRoute>} />
            <Route path="premium" element={<Premium />} />
            <Route path="settings" element={<SettingsSubpage />} />
            <Route path="about" element={<About />} />
            <Route path="privacy" element={<PrivacyPolicy />} />
            <Route path="terms" element={<TermsOfService />} />
            <Route path="support" element={<Support />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </RouteErrorBoundary>
  );
}

export default App;
