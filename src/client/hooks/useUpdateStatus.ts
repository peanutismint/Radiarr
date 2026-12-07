import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { UpdateStatus } from '../../shared/types.ts';
import { apiFetch } from '../utils/apiInterceptor.ts';

/**
 * One shared "is there a newer Radiarr?" check for the whole web UI: the Settings tab's
 * small badge and the update card inside Settings read the same answer. The server caches
 * GitHub's reply, so this is cheap to call on every launch.
 */

const DISMISS_KEY = 'radiarr.update.dismissedVersion';

let status: UpdateStatus | null = null;
let checking = false;
let dismissedVersion: string | null = readDismissed();
const listeners = new Set<() => void>();
interface Snapshot {
  status: UpdateStatus | null;
  checking: boolean;
  dismissedVersion: string | null;
}
let snapshot: Snapshot = { status, checking, dismissedVersion };

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

function emit() {
  snapshot = { status, checking, dismissedVersion };
  for (const l of listeners) l();
}

let started = false;

export async function checkForUpdates(force = false): Promise<UpdateStatus | null> {
  if (checking) return status;
  checking = true;
  emit();
  try {
    const res = await apiFetch(`/api/update/status${force ? '?force=1' : ''}`);
    if (res.ok) {
      status = (await res.json()) as UpdateStatus;
    }
  } catch {
    // Offline or an older server: just show nothing.
  } finally {
    checking = false;
    emit();
  }
  return status;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpdateStatus(enabled = true) {
  const snap = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);

  useEffect(() => {
    if (!enabled || started) return;
    started = true;
    void checkForUpdates();
  }, [enabled]);

  const dismiss = useCallback(() => {
    if (!status?.latestVersion) return;
    dismissedVersion = status.latestVersion;
    try {
      localStorage.setItem(DISMISS_KEY, dismissedVersion);
    } catch {
      // Storage unavailable: hidden for this visit only.
    }
    emit();
  }, []);

  const s = snap.status;
  const available = !!s?.available;
  const dismissed = available && !!s?.latestVersion && snap.dismissedVersion === s.latestVersion;

  return {
    status: s,
    checking: snap.checking,
    /** A newer version exists and the user hasn't hidden it. */
    showNotice: available && !dismissed,
    dismissed,
    dismiss,
    recheck: () => checkForUpdates(true),
  };
}
