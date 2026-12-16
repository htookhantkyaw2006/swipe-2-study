import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../lib/useAuth.js';
import { guestImportService } from '../lib/guestImport.js';
import { createGuestImportController, guestImportRouteAllowed } from '../lib/guestImportController.js';
import { GuestImportContext } from '../lib/guestImportContext.js';

// Quietly adds this device's guest learning to the account that signs in.
// There is no dialog: the learner is never asked, and a failure leaves the
// account as it is.
export default function GuestImportProvider({ children, service = guestImportService }) {
  const auth = useAuth();
  const { pathname } = useLocation();
  const [controller] = useState(() => createGuestImportController(service));
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  const ready = Boolean(auth.user?.id && !auth.loading && !auth.isTransitioning && !auth.error
    && !auth.passwordRecoveryUserId && Number.isSafeInteger(auth.generation));
  const ownerId = ready ? auth.user.id : null;
  const generation = ready ? auth.generation : null;
  const allowed = ready && guestImportRouteAllowed(pathname);

  useEffect(() => () => controller.cancel(), [controller]);
  useEffect(() => {
    controller.setAccount(ownerId ? { id: ownerId, generation } : null);
    if (allowed) void controller.run();
  }, [controller, ownerId, generation, allowed]);

  return <GuestImportContext.Provider value={{ learningVersion: state.learningVersion }}>
    {children}
  </GuestImportContext.Provider>;
}
