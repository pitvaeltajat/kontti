export const DRAFT_VERSION = 1;
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DRAFT_KEY_PREFIX = 'kontti-draft';

export type DraftValues = Record<string, string | string[]>;
export type DraftRecord = { version: number; savedAt: number; values: DraftValues };
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Stable storage key for one form instance: form + record + signed-in user. */
export function draftKey(parts: { form: string; recordId: string; user: string }): string {
  const user = parts.user.trim().toLowerCase() || 'anonymous';
  return `${DRAFT_KEY_PREFIX}:v${DRAFT_VERSION}:${parts.form}:${parts.recordId}:${user}`;
}

/** A draft older than the TTL (or with an unusable timestamp) is expired. */
export function isExpired(savedAt: number, now: number): boolean {
  if (!Number.isFinite(savedAt)) return true;
  return now - savedAt > DRAFT_TTL_MS;
}

export function serializeDraft(values: DraftValues, savedAt: number): string {
  const record: DraftRecord = { version: DRAFT_VERSION, savedAt, values };
  return JSON.stringify(record);
}

function isDraftValues(value: unknown): value is DraftValues {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(
    (entry) =>
      typeof entry === 'string' ||
      (Array.isArray(entry) && entry.every((item) => typeof item === 'string')),
  );
}

/** Parse a stored draft, rejecting wrong versions, malformed data and expiry. */
export function parseDraft(raw: string | null, now: number): DraftRecord | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Partial<DraftRecord>;
  if (record.version !== DRAFT_VERSION) return null;
  if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) return null;
  if (!isDraftValues(record.values)) return null;
  if (isExpired(record.savedAt, now)) return null;
  return { version: DRAFT_VERSION, savedAt: record.savedAt, values: record.values };
}

/** Read a draft, removing an expired or malformed entry as a side effect. */
export function readDraft(storage: DraftStorage, key: string, now: number): DraftRecord | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  const record = parseDraft(raw, now);
  if (!record && raw !== null) {
    try {
      storage.removeItem(key);
    } catch {
      // A storage that cannot be read cannot be cleaned either; ignore.
    }
  }
  return record;
}

/** Persist a draft. Returns false on quota/private-mode failures; never throws. */
export function writeDraft(
  storage: DraftStorage,
  key: string,
  values: DraftValues,
  now: number,
): boolean {
  try {
    storage.setItem(key, serializeDraft(values, now));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to do if storage is unavailable.
  }
}

/** Snapshot a form's fields, skipping files and folding repeated keys into arrays. */
export function formDataToDraft(formData: FormData): DraftValues {
  const values: DraftValues = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== 'string') continue;
    const existing = values[key];
    if (existing === undefined) {
      values[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      values[key] = [existing, value];
    }
  }
  return values;
}

/** Human-readable Finnish age, e.g. "juuri nyt" or "2 minuuttia sitten". */
export function formatDraftAge(savedAt: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - savedAt) / 60_000);
  if (minutes < 1) return 'juuri nyt';
  if (minutes < 60) {
    return minutes === 1 ? '1 minuutti sitten' : `${minutes} minuuttia sitten`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return hours === 1 ? '1 tunti sitten' : `${hours} tuntia sitten`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 päivä sitten' : `${days} päivää sitten`;
}

/** Set a text/select/textarea field, or select a radio in a group. */
export function setFormField(form: HTMLFormElement, name: string, value: string): void {
  const element = form.elements.namedItem(name);
  if (!element) return;
  if (element instanceof RadioNodeList) {
    element.value = value;
    return;
  }
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    element.value = value;
  }
}

/** Set a checkbox (or every checkbox in a same-named group). */
export function setFormCheckbox(form: HTMLFormElement, name: string, checked: boolean): void {
  const element = form.elements.namedItem(name);
  if (!element) return;
  if (element instanceof RadioNodeList) {
    for (const node of element) {
      if (node instanceof HTMLInputElement) node.checked = checked;
    }
    return;
  }
  if (element instanceof HTMLInputElement) {
    element.checked = checked;
  }
}
