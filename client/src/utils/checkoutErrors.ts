import { ApiError } from './api';

const SAFE = 'No Pi payment was opened, and your selection and event data are safe.';

const CHECKOUT_COPY = new Map<string, string>([
  ['UNAUTHORIZED', 'Sign in with Pi to continue checkout. Nothing was charged and your selection is saved.'],
  ['BILLING_RAIL_UNAVAILABLE', 'Pi checkout is not available right now. Nothing was charged, and your selection and event data are safe. Please try again later.'],
  ['UNKNOWN_SKU', 'This pass is no longer available. Choose another pass. ' + SAFE],
  ['Unknown SKU', 'This pass is no longer available. Choose another pass. ' + SAFE],
  ['INVALID_IDEMPOTENCY_KEY', 'Checkout could not be started. Close this window and open the pass again. ' + SAFE],
  ['IDEMPOTENCY_KEY_CONFLICT', 'This checkout belongs to a different pass. Close this window and open the pass again. ' + SAFE],
  ['CHECKOUT_UNAVAILABLE', 'Pi checkout is temporarily unavailable. Please try again. ' + SAFE],
  ['INVALID_RESPONSE', 'Could not confirm checkout. The checkout service returned an incomplete response. Please try again. ' + SAFE],
  ['ROOM_STORAGE_UNAVAILABLE', 'Pi checkout is temporarily unavailable. Please try again. ' + SAFE],
]);

export function checkoutErrorCopy(error: unknown): string {
  if (error instanceof ApiError) {
    const copy = CHECKOUT_COPY.get(error.code);
    if (copy) return copy;
    if (error.status === 401) return CHECKOUT_COPY.get('UNAUTHORIZED')!;
    if (error.status === 403) return 'You do not have permission to check out this pass. ' + SAFE;
    if (error.status === 429) return 'Too many checkout attempts. Wait a moment and try again. ' + SAFE;
    if (error.status === 503) return CHECKOUT_COPY.get('BILLING_RAIL_UNAVAILABLE')!;
    return 'Could not confirm checkout. Please try again. ' + SAFE;
  }
  if (error instanceof TypeError) {
    return 'Could not confirm checkout. Check your connection and try again. ' + SAFE;
  }
  return 'Could not confirm checkout. Please try again. ' + SAFE;
}

export function checkoutSignInErrorCopy(error: unknown): string {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    return 'Pi could not verify your sign-in. Sign in with Pi again. Nothing was charged.';
  }
  if (error instanceof TypeError) {
    return 'Pi sign-in did not complete. Check your connection and try again. Nothing was charged.';
  }
  return 'Pi sign-in did not complete. Open GatherRoom in Pi Browser and try again. Nothing was charged.';
}
