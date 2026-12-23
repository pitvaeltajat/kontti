'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  clearDraft,
  draftKey,
  formDataToDraft,
  readDraft,
  writeDraft,
  type DraftRecord,
  type DraftStorage,
  type DraftValues,
} from '@/lib/formDraft';

export type DraftStatus = 'idle' | 'saving' | 'saved';

export type UseFormDraftOptions = {
  form: string;
  recordId: string;
  user: string;
  apply: (values: DraftValues, form: HTMLFormElement) => void;
  recordUpdatedAt?: string | null;
  debounceMs?: number;
};

export type UseFormDraftResult = {
  formRef: RefObject<HTMLFormElement | null>;
  status: DraftStatus;
  savedAt: number | null;
  pending: DraftRecord | null;
  recordChanged: boolean;
  restore: () => void;
  discard: () => void;
  clear: () => void;
  touch: () => void;
};

/**
 * Drafts are snapshotted from `new FormData(form)` wholesale, so they can hold
 * sensitive admin-entered values (e.g. the Kammi door keycode, invoice
 * iban/bic). Accepted trade-off: drafts are keyed per signed-in user
 * (`draftKey`), expire after 7 days, and live only in the admin's own browser —
 * the same data is already rendered in the DOM to the authenticated admin.
 */
/** localStorage, or null when unavailable (SSR, private mode, blocked). */
function getStorage(): DraftStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Autosave a form's fields to localStorage and offer to restore them. The form
 * always loads from server data; a draft is applied only via `restore()`.
 */
export function useFormDraft(options: UseFormDraftOptions): UseFormDraftResult {
  const { form, recordId, user, recordUpdatedAt, debounceMs = 1500 } = options;

  const formRef = useRef<HTMLFormElement | null>(null);
  const applyRef = useRef(options.apply);
  const pendingRef = useRef<DraftRecord | null>(null);

  const [status, setStatus] = useState<DraftStatus>('idle');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [pending, setPending] = useState<DraftRecord | null>(null);

  const key = draftKey({ form, recordId, user });

  useEffect(() => {
    applyRef.current = options.apply;
  }, [options.apply]);

  // Read the draft after mount so SSR and the first client render agree.
  useEffect(() => {
    const storage = getStorage();
    if (!storage) return;
    const record = readDraft(storage, key, Date.now());
    pendingRef.current = record;
    setPending(record);
  }, [key]);

  // Debounced autosave on any input/change/click inside the form.
  useEffect(() => {
    const element = formRef.current;
    if (!element) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const save = () => {
      const storage = getStorage();
      if (!storage) return;
      const now = Date.now();
      const values = formDataToDraft(new FormData(element));
      if (writeDraft(storage, key, values, now)) {
        setStatus('saved');
        setSavedAt(now);
      }
    };

    const schedule = () => {
      if (pendingRef.current) return; // paused until the banner is resolved
      setStatus('saving');
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, debounceMs);
    };

    element.addEventListener('input', schedule);
    element.addEventListener('change', schedule);
    element.addEventListener('click', schedule);
    return () => {
      element.removeEventListener('input', schedule);
      element.removeEventListener('change', schedule);
      element.removeEventListener('click', schedule);
      if (timer) clearTimeout(timer);
    };
  }, [key, debounceMs]);

  const restore = useCallback(() => {
    const element = formRef.current;
    const record = pendingRef.current;
    if (!element || !record) return;
    applyRef.current(record.values, element);
    pendingRef.current = null;
    setPending(null);
  }, []);

  const discard = useCallback(() => {
    const storage = getStorage();
    if (storage) clearDraft(storage, key);
    pendingRef.current = null;
    setPending(null);
  }, [key]);

  const clear = useCallback(() => {
    const storage = getStorage();
    if (storage) clearDraft(storage, key);
    pendingRef.current = null;
    setPending(null);
    setStatus('idle');
    setSavedAt(null);
  }, [key]);

  const touch = useCallback(() => {
    const element = formRef.current;
    const storage = getStorage();
    if (!element || !storage) return;
    const now = Date.now();
    const values = formDataToDraft(new FormData(element));
    if (writeDraft(storage, key, values, now)) {
      setStatus('saved');
      setSavedAt(now);
    }
  }, [key]);

  const recordChanged =
    pending != null && recordUpdatedAt != null && Date.parse(recordUpdatedAt) > pending.savedAt;

  return {
    formRef,
    status,
    savedAt,
    pending,
    recordChanged,
    restore,
    discard,
    clear,
    touch,
  };
}
