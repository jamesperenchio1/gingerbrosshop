import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * The selected plan lives in the URL (`?plan=weekly|2week|monthly`) so a
 * reload, a shared link or the Thai/English switch keeps the shopper's choice.
 *
 * It is deliberately read *after* mount: product pages are prerendered with the
 * one-time price, so applying `?plan=` during the first client render made the
 * hydrated text disagree with the static HTML and React threw hydration error
 * #418 on every plan URL. `plan` is null for the first paint and becomes the
 * URL value in an effect.
 */
export function usePlanQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlPlan = searchParams.get('plan');
  const [plan, setPlan] = useState<string | null>(null);

  useEffect(() => {
    setPlan(urlPlan);
  }, [urlPlan]);

  const setPlanParam = useCallback((next: string | null) => {
    setPlan(next);
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (next) params.set('plan', next);
      else params.delete('plan');
      return params;
    }, { replace: true });
  }, [setSearchParams]);

  return { plan, setPlanParam };
}
