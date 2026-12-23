import { describe, expect, it } from 'vitest';
import {
  DRAFT_KEY_PREFIX,
  DRAFT_TTL_MS,
  DRAFT_VERSION,
  clearDraft,
  draftKey,
  formDataToDraft,
  formatDraftAge,
  isExpired,
  parseDraft,
  readDraft,
  serializeDraft,
  writeDraft,
  type DraftStorage,
  type DraftValues,
} from '@/lib/formDraft';

type FakeStorage = DraftStorage & { map: Map<string, string> };

function fakeStorage(initial: Record<string, string> = {}): FakeStorage {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

const NOW = 1_700_000_000_000;

describe('draftKey', () => {
  it('is stable for the same parts', () => {
    const parts = { form: 'item', recordId: 'new', user: 'Admin@Example.com' };
    expect(draftKey(parts)).toBe(draftKey(parts));
  });

  it('builds the documented key shape and lower-cases the user', () => {
    expect(draftKey({ form: 'item', recordId: 'new', user: 'Admin@Example.com' })).toBe(
      `${DRAFT_KEY_PREFIX}:v${DRAFT_VERSION}:item:new:admin@example.com`,
    );
  });

  it('differs by form, record and user', () => {
    const base = { form: 'item', recordId: 'new', user: 'a@b.fi' };
    expect(draftKey(base)).not.toBe(draftKey({ ...base, form: 'invoice-settings' }));
    expect(draftKey(base)).not.toBe(draftKey({ ...base, recordId: 'abc' }));
    expect(draftKey(base)).not.toBe(draftKey({ ...base, user: 'c@d.fi' }));
  });

  it('falls back to anonymous for an empty user', () => {
    expect(draftKey({ form: 'item', recordId: 'new', user: '' })).toContain(':anonymous');
    expect(draftKey({ form: 'item', recordId: 'new', user: '   ' })).toContain(':anonymous');
  });
});

describe('serializeDraft / parseDraft', () => {
  it('round-trips values, version and timestamp', () => {
    const values: DraftValues = { name: 'Kesäleiri', notificationEmails: ['a@b.fi', 'c@d.fi'] };
    const parsed = parseDraft(serializeDraft(values, NOW), NOW);
    expect(parsed).toEqual({ version: DRAFT_VERSION, savedAt: NOW, values });
  });

  it('rejects null and malformed JSON', () => {
    expect(parseDraft(null, NOW)).toBeNull();
    expect(parseDraft('not json', NOW)).toBeNull();
    expect(parseDraft('[]', NOW)).toBeNull();
  });

  it('rejects a wrong version', () => {
    const raw = JSON.stringify({ version: DRAFT_VERSION + 1, savedAt: NOW, values: {} });
    expect(parseDraft(raw, NOW)).toBeNull();
  });

  it('rejects a non-finite or non-numeric savedAt', () => {
    expect(parseDraft('{"version":1,"savedAt":null,"values":{}}', NOW)).toBeNull();
    expect(parseDraft('{"version":1,"savedAt":"x","values":{}}', NOW)).toBeNull();
  });

  it('rejects malformed values', () => {
    expect(parseDraft('{"version":1,"savedAt":1,"values":[]}', NOW)).toBeNull();
    expect(parseDraft('{"version":1,"savedAt":1,"values":{"a":5}}', NOW)).toBeNull();
    expect(parseDraft('{"version":1,"savedAt":1,"values":{"a":[1]}}', NOW)).toBeNull();
  });
});

describe('isExpired', () => {
  it('is false at exactly the TTL and true just past it', () => {
    expect(isExpired(NOW, NOW + DRAFT_TTL_MS)).toBe(false);
    expect(isExpired(NOW, NOW + DRAFT_TTL_MS + 1)).toBe(true);
  });

  it('treats a non-finite timestamp as expired', () => {
    expect(isExpired(Number.NaN, NOW)).toBe(true);
  });
});

describe('readDraft', () => {
  it('returns a valid draft and keeps it', () => {
    const storage = fakeStorage();
    const key = 'k';
    writeDraft(storage, key, { name: 'x' }, NOW);
    expect(readDraft(storage, key, NOW)?.values).toEqual({ name: 'x' });
    expect(storage.map.has(key)).toBe(true);
  });

  it('removes an expired entry', () => {
    const storage = fakeStorage();
    const key = 'k';
    writeDraft(storage, key, { name: 'x' }, NOW);
    expect(readDraft(storage, key, NOW + DRAFT_TTL_MS + 1)).toBeNull();
    expect(storage.map.has(key)).toBe(false);
  });

  it('removes a malformed entry', () => {
    const storage = fakeStorage({ k: 'garbage' });
    expect(readDraft(storage, 'k', NOW)).toBeNull();
    expect(storage.map.has('k')).toBe(false);
  });

  it('returns null for a missing key without touching storage', () => {
    const storage = fakeStorage();
    expect(readDraft(storage, 'missing', NOW)).toBeNull();
    expect(storage.map.size).toBe(0);
  });
});

describe('writeDraft', () => {
  it('stores the serialized draft and returns true', () => {
    const storage = fakeStorage();
    expect(writeDraft(storage, 'k', { name: 'x' }, NOW)).toBe(true);
    expect(parseDraft(storage.map.get('k') ?? null, NOW)?.values).toEqual({ name: 'x' });
  });

  it('returns false when storage throws', () => {
    const storage: DraftStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    expect(writeDraft(storage, 'k', { name: 'x' }, NOW)).toBe(false);
  });
});

describe('clearDraft', () => {
  it('removes the entry', () => {
    const storage = fakeStorage();
    writeDraft(storage, 'k', { name: 'x' }, NOW);
    clearDraft(storage, 'k');
    expect(storage.map.has('k')).toBe(false);
  });

  it('does not throw when storage throws', () => {
    const storage: DraftStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {
        throw new Error('nope');
      },
    };
    expect(() => clearDraft(storage, 'k')).not.toThrow();
  });
});

describe('formDataToDraft', () => {
  it('keeps single values as strings', () => {
    const formData = new FormData();
    formData.append('name', 'Kesäleiri');
    expect(formDataToDraft(formData)).toEqual({ name: 'Kesäleiri' });
  });

  it('folds repeated keys into arrays', () => {
    const formData = new FormData();
    formData.append('notificationEmails', 'a@b.fi');
    formData.append('notificationEmails', 'c@d.fi');
    expect(formDataToDraft(formData)).toEqual({
      notificationEmails: ['a@b.fi', 'c@d.fi'],
    });
  });

  it('skips file values', () => {
    const formData = new FormData();
    formData.append('name', 'x');
    formData.append('image', new File(['bytes'], 'image.png'));
    expect(formDataToDraft(formData)).toEqual({ name: 'x' });
  });
});

describe('formatDraftAge', () => {
  it('formats sub-minute ages as "juuri nyt"', () => {
    expect(formatDraftAge(NOW, NOW)).toBe('juuri nyt');
    expect(formatDraftAge(NOW, NOW + 30_000)).toBe('juuri nyt');
  });

  it('formats minutes with singular and plural', () => {
    expect(formatDraftAge(NOW, NOW + 60_000)).toBe('1 minuutti sitten');
    expect(formatDraftAge(NOW, NOW + 2 * 60_000)).toBe('2 minuuttia sitten');
  });

  it('formats hours with singular and plural', () => {
    expect(formatDraftAge(NOW, NOW + 60 * 60_000)).toBe('1 tunti sitten');
    expect(formatDraftAge(NOW, NOW + 3 * 60 * 60_000)).toBe('3 tuntia sitten');
  });

  it('formats days with singular and plural', () => {
    expect(formatDraftAge(NOW, NOW + 24 * 60 * 60_000)).toBe('1 päivä sitten');
    expect(formatDraftAge(NOW, NOW + 3 * 24 * 60 * 60_000)).toBe('3 päivää sitten');
  });
});
