'use client';

import { unstable_isUnrecognizedActionError, unstable_rethrow } from 'next/navigation';
import type { ActionResult } from '@/lib/actions/admin';

export type FormActionResult = ActionResult & { staleDeploy?: true };

/** True when the action failed because the client is from an older deployment. */
export function isStaleDeploy(state: FormActionResult | undefined): boolean {
  return state?.staleDeploy === true;
}

type AdminAction = (prev: ActionResult | undefined, formData: FormData) => Promise<ActionResult>;

/**
 * Wrap a server action so a stale-deploy failure becomes a sentinel result
 * instead of an unhandled rejection. Redirect/notFound errors are re-thrown for
 * the framework; every other error is preserved.
 */
export function guardAction(
  action: AdminAction,
): (prev: ActionResult | undefined, formData: FormData) => Promise<FormActionResult> {
  return async (prev, formData) => {
    try {
      return await action(prev, formData);
    } catch (error) {
      if (unstable_isUnrecognizedActionError(error)) return { staleDeploy: true };
      unstable_rethrow(error);
      throw error;
    }
  };
}
