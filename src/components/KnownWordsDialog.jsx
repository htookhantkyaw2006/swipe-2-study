import { useEffect, useRef, useState } from 'react';
import AppDialog from './ui/AppDialog.jsx';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import './KnownWordsDialog.css';

/**
 * KnownWordsDialog
 *
 * Opened from the Known card. Says how many words of this level (for example
 * HSK 2) carry a right swipe, and offers to clear them, which empties their
 * ticks in the Browse Words table. Other levels are left alone. Confirmation is
 * a second step inside the same dialog, so the count is still on screen when
 * the warning is read.
 */
export default function KnownWordsDialog({
  open = false,
  levelName = '',
  knownInLevel = 0,
  levelTotal = 0,
  isGuest = true,
  pending = false,
  error = null,
  onConfirmReset,
  onClose,
}) {
  const [confirming, setConfirming] = useState(false);
  const confirmButtonRef = useRef(null);

  // Opening again starts on the count, never on a warning left over from last
  // time.
  useEffect(() => {
    if (open) setConfirming(false);
  }, [open]);

  useEffect(() => {
    if (confirming && !pending) {
      const timer = setTimeout(() => confirmButtonRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [confirming, pending]);

  if (!open) return null;

  const handleClose = () => {
    if (pending) return;
    if (onClose) onClose();
  };

  const nothingToClear = knownInLevel === 0;
  const levelLabel = levelName || 'this level';

  return (
    <AppDialog
      label="Known words"
      onClose={handleClose}
      className="known-words-dialog"
    >
      <div className="known-words-dialog__container" aria-busy={pending}>

        <div className="known-words-dialog__head">
          <div className="known-words-dialog__badge">
            <CheckCircle2 size={22} strokeWidth={2.5} aria-hidden="true" />
          </div>
          <div>
            <h2 className="known-words-dialog__title">Known words</h2>
            {levelName ? (
              <p className="known-words-dialog__scope">{levelName}</p>
            ) : null}
          </div>
        </div>

        <div className="known-words-dialog__count">
          <div className="known-words-dialog__count-value">{knownInLevel.toLocaleString()}</div>
          <p className="known-words-dialog__count-label">
            {knownInLevel === 1 ? 'word marked known' : 'words marked known'}
          </p>
          {levelTotal > 0 ? (
            <p className="known-words-dialog__level">
              {knownInLevel.toLocaleString()} of {levelTotal.toLocaleString()} in {levelLabel}
            </p>
          ) : null}
        </div>

        {!confirming ? (
          <p className="known-words-dialog__note">
            A word counts as known once you swipe it right, and it is ticked in the
            status column of Browse Words.
          </p>
        ) : (
          <p className="known-words-dialog__warning">
            <strong>This clears every tick in {levelLabel}.</strong>{' '}
            Its progress goes back to zero and its swipe sessions start from the
            beginning again.{' '}
            {isGuest
              ? 'It applies to this device.'
              : 'It applies to your account, so it reaches your other devices too.'}{' '}
            Your other levels, saved words and review queue are left alone.
            This cannot be undone.
          </p>
        )}

        {error ? (
          <div className="known-words-dialog__error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <p>{error}</p>
          </div>
        ) : null}

        <div className="known-words-dialog__actions">
          {!confirming ? (
            <>
              <button
                type="button"
                className="known-words-dialog__btn known-words-dialog__btn--quiet"
                onClick={handleClose}
              >
                Close
              </button>
              <button
                type="button"
                className="known-words-dialog__btn known-words-dialog__btn--danger"
                onClick={() => setConfirming(true)}
                disabled={nothingToClear}
                title={nothingToClear ? 'No words are marked known yet' : undefined}
              >
                Reset known words
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="known-words-dialog__btn known-words-dialog__btn--quiet"
                onClick={() => setConfirming(false)}
                disabled={pending}
              >
                Cancel
              </button>
              <button
                type="button"
                ref={confirmButtonRef}
                className="known-words-dialog__btn known-words-dialog__btn--danger"
                onClick={() => onConfirmReset?.()}
                disabled={pending}
              >
                {pending
                  ? 'Resetting…'
                  : `Reset ${knownInLevel.toLocaleString()} ${knownInLevel === 1 ? 'word' : 'words'}`}
              </button>
            </>
          )}
        </div>

      </div>
    </AppDialog>
  );
}
