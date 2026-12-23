import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isUnrecognized, rethrow } = vi.hoisted(() => ({
  isUnrecognized: vi.fn(),
  rethrow: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  unstable_isUnrecognizedActionError: isUnrecognized,
  unstable_rethrow: rethrow,
}));

import { guardAction, isStaleDeploy } from '@/lib/staleDeploy';
import type { ActionResult } from '@/lib/actions/admin';

const formData = new FormData();

beforeEach(() => {
  isUnrecognized.mockReset();
  rethrow.mockReset();
});

describe('guardAction', () => {
  it('passes a successful result through unchanged', async () => {
    isUnrecognized.mockReturnValue(false);
    const action = vi.fn(async (): Promise<ActionResult> => ({ ok: true }));
    const guarded = guardAction(action);
    await expect(guarded(undefined, formData)).resolves.toEqual({ ok: true });
    expect(action).toHaveBeenCalledWith(undefined, formData);
  });

  it('turns an unrecognized-action error into the stale sentinel', async () => {
    isUnrecognized.mockReturnValue(true);
    const action = vi.fn(async (): Promise<ActionResult> => {
      throw new Error('Failed to find Server Action');
    });
    await expect(guardAction(action)(undefined, formData)).resolves.toEqual({ staleDeploy: true });
    expect(rethrow).not.toHaveBeenCalled();
  });

  it('re-throws a redirect error via unstable_rethrow', async () => {
    isUnrecognized.mockReturnValue(false);
    const redirectError = new Error('NEXT_REDIRECT');
    rethrow.mockImplementation((error: unknown) => {
      throw error;
    });
    const action = vi.fn(async (): Promise<ActionResult> => {
      throw redirectError;
    });
    await expect(guardAction(action)(undefined, formData)).rejects.toBe(redirectError);
    expect(rethrow).toHaveBeenCalledWith(redirectError);
  });

  it('re-throws every other error', async () => {
    isUnrecognized.mockReturnValue(false);
    rethrow.mockImplementation(() => {});
    const otherError = new Error('boom');
    const action = vi.fn(async (): Promise<ActionResult> => {
      throw otherError;
    });
    await expect(guardAction(action)(undefined, formData)).rejects.toBe(otherError);
    expect(rethrow).toHaveBeenCalledWith(otherError);
  });
});

describe('isStaleDeploy', () => {
  it('is true only for the stale sentinel', () => {
    expect(isStaleDeploy({ staleDeploy: true })).toBe(true);
    expect(isStaleDeploy({ error: 'x' })).toBe(false);
    expect(isStaleDeploy({ ok: true })).toBe(false);
    expect(isStaleDeploy(undefined)).toBe(false);
  });
});
