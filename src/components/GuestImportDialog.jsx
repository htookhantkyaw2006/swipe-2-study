import AppDialog from './ui/AppDialog.jsx';
import { AlertCircle, X, Sparkles } from 'lucide-react';
import './GuestImportDialog.css';

/**
 * GuestImportDialog
 *
 * Asks the one question a learner signing in with guest data has to answer:
 * do those words join this account, or not?
 *
 * A retry is not that question. The choice was made last time and the service
 * holds it; only finishing it is left. So a retry shows the one button that
 * carries on, never the other greyed out beside it, which read as a choice the
 * learner was being refused.
 *
 * All state, persistence, sync, and routing are owned by the parent.
 *
 * Props:
 * - open: boolean (dialog mounts only when true)
 * - summary: Array<{ languageId, languageLabel, savedWords, reviewWords, progressRecords }>
 * - pending: boolean (disables actions and suppresses dismissal while parent is working)
 * - error: string | null (accessible error banner for retries)
 * - onChoose: (choice: 'merge' | 'account-only') => void
 * - onClose: () => void (dismissal or "Decide later" - never implies a choice)
 * - onReload: () => void
 * - isRetry: boolean (true when retrying an unresolved durable request)
 * - retryChoice: 'merge' | 'account-only' | null (the immutable choice of the unresolved request)
 */

function count(value, one, many) {
  const n = value ?? 0;
  return (
    <span className="guest-import-dialog__stat">
      <strong>{n}</strong> {n === 1 ? one : many}
    </span>
  );
}

export default function GuestImportDialog({
  open = false,
  summary = [],
  pending = false,
  error = null,
  onChoose,
  onClose,
  onReload,
  isRetry = false,
  retryChoice = null,
}) {
  if (!open) {
    return null;
  }

  const handleClose = () => {
    if (pending) return;
    if (onClose) onClose();
  };

  const handleChoose = (choice) => {
    if (pending) return;
    if (isRetry && retryChoice && choice !== retryChoice) return;
    if (onChoose) onChoose(choice);
  };

  const records = Array.isArray(summary) ? summary : [];

  const resuming = isRetry && retryChoice;
  const title = !resuming
    ? 'Add your guest progress to this account?'
    : (retryChoice === 'merge'
      ? 'Finish adding your guest progress'
      : 'Finish keeping your guest progress out');

  const intro = !resuming
    ? 'You studied these before signing in, so they are saved on this device and not in your account yet.'
    : (retryChoice === 'merge'
      ? 'You chose to add them last time and it did not finish. Nothing was lost — you can pick up where you left off.'
      : 'You chose to leave them out last time and it did not finish. Nothing was lost — you can confirm that again.');

  // The thing most worth knowing is that neither answer throws anything away.
  // On a retry the intro has already said so, so it is not repeated.
  const reassurance = resuming
    ? null
    : 'Your guest records are kept on this device either way, so nothing is lost.';

  return (
    <AppDialog
      label={title}
      onClose={handleClose}
      className="guest-import-dialog"
    >
      <div className="guest-import-dialog__container" aria-busy={pending}>
        <div className="guest-import-dialog__header">
          <div className="guest-import-dialog__header-badge" aria-hidden="true">
            <Sparkles size={20} />
          </div>
          <div className="guest-import-dialog__header-text">
            <h2 className="guest-import-dialog__title">{title}</h2>
          </div>
          <button
            type="button"
            className="guest-import-dialog__close-btn"
            onClick={handleClose}
            aria-label="Close dialog"
            disabled={pending}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p className="guest-import-dialog__intro">{intro}</p>
        {reassurance && <p className="guest-import-dialog__device-note">{reassurance}</p>}

        {error && (
          <div className="guest-import-dialog__error" role="alert">
            <AlertCircle size={18} aria-hidden="true" className="guest-import-dialog__error-icon" />
            <span>{error}</span>
          </div>
        )}
        {error && onReload && <button type="button" className="guest-import-dialog__reload" disabled={pending} onClick={onReload}>Check again</button>}

        {pending && (
          <div className="guest-import-dialog__pending" role="status" aria-live="polite">
            <div className="auth-spinner" aria-hidden="true" />
            <span>Please wait…</span>
          </div>
        )}

        <div className="guest-import-dialog__summary" role="region" tabIndex={0} aria-label="Guest study summary">
          {records.length > 0 ? (
            records.map((item, index) => (
              <div
                key={item.languageId || index}
                className="guest-import-dialog__summary-card"
              >
                <div className="guest-import-dialog__summary-label">
                  {item.languageLabel || item.languageId || 'Language course'}
                </div>
                <div className="guest-import-dialog__summary-stats">
                  {count(item.savedWords, 'saved word', 'saved words')}
                  <span className="guest-import-dialog__stat-divider" aria-hidden="true">•</span>
                  {count(item.reviewWords, 'review word', 'review words')}
                  <span className="guest-import-dialog__stat-divider" aria-hidden="true">•</span>
                  {count(item.progressRecords, 'word studied', 'words studied')}
                </div>
              </div>
            ))
          ) : (
            <div className="guest-import-dialog__summary-empty">
              {resuming && retryChoice === 'account-only'
                ? 'Nothing to add — your account keeps the data it already has.'
                : 'No guest study records found on this device.'}
            </div>
          )}
        </div>

        <div className="guest-import-dialog__actions">
          {(!resuming || retryChoice === 'merge') && (
            <div className="guest-import-dialog__action-group">
              <button
                type="button"
                className="btn-primary guest-import-dialog__btn guest-import-dialog__btn--merge"
                disabled={pending}
                onClick={() => handleChoose('merge')}
              >
                {resuming ? 'Finish adding them' : 'Add them to my account'}
              </button>
              <p className="guest-import-dialog__action-hint">
                These words join this account. Where a word is in both, the one already in your account is kept.
              </p>
            </div>
          )}

          {(!resuming || retryChoice === 'account-only') && (
            <div className="guest-import-dialog__action-group">
              <button
                type="button"
                className={`${resuming ? 'btn-primary' : 'btn-secondary'} guest-import-dialog__btn guest-import-dialog__btn--account-only`}
                disabled={pending}
                onClick={() => handleChoose('account-only')}
              >
                {resuming ? 'Finish leaving them out' : 'Leave them out'}
              </button>
              <p className="guest-import-dialog__action-hint">
                Your account carries on with the data it already has.
              </p>
            </div>
          )}

          <div className="guest-import-dialog__action-group guest-import-dialog__action-group--later">
            <button
              type="button"
              className="btn-outlined guest-import-dialog__btn guest-import-dialog__btn--later"
              disabled={pending}
              onClick={handleClose}
            >
              Decide later
            </button>
            <p className="guest-import-dialog__action-hint">
              Nothing changes, and you will be asked again next time.
            </p>
          </div>
        </div>
      </div>
    </AppDialog>
  );
}
