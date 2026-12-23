import { ApiError } from '@/lib/http';

/** Server `code` → i18n key, so checkout failures speak the shopper's language. */
const CHECKOUT_ERROR_KEYS: Record<string, string> = {
  MIXED_SUBSCRIPTION_INTERVALS: 'checkoutErrorMixedIntervals',
  MIXED_ONE_TIME_AND_SUBSCRIPTION: 'checkoutErrorMixedTypes',
  COD_SUBSCRIPTION: 'checkoutErrorCod',
  ITEM_UNAVAILABLE: 'checkoutErrorUnavailable',
  GIFT_EMAIL_INVALID: 'giftEmailInvalid',
  RATE_LIMITED: 'checkoutErrorRateLimited',
  CART_EMPTY: 'cartEmpty',
  SERVER: 'checkoutFailed',
};

export function checkoutErrorMessage(err: unknown, locale: string, t: (key: string) => string) {
  const key = err instanceof ApiError && err.code ? CHECKOUT_ERROR_KEYS[err.code] : undefined;
  if (key) return t(key);
  if (err instanceof ApiError && err.status === 0) return t('checkoutOffline');
  if (locale === 'en' && err instanceof ApiError && err.status === 400 && err.message) return err.message;
  return t('checkoutFailed');
}
