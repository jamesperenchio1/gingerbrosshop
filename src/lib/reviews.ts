import { useCallback, useEffect, useMemo, useState } from 'react';
import { reviewFamily } from '@/lib/reviewFamily';

export interface Review {
  id: string;
  productId: string;
  name: string;
  rating: number;
  text: string;
  createdAt: string;
}

export interface ReviewSummary {
  average: number;
  count: number;
}

export interface UseProductReviewsResult {
  reviews: Review[];
  average: number;
  count: number;
  loading: boolean;
  error: string | null;
  submitReview: (input: { name: string; rating: number; text: string }) => Promise<void>;
}

export function useProductReviews(productId: string | undefined): UseProductReviewsResult {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Reviews are shared by every pack of a drink: switching ×1/×3/×6 keeps them
  // on screen and fetches nothing.
  const family = productId ? reviewFamily(productId) : undefined;
  const [loadedFamily, setLoadedFamily] = useState(family);
  if (family !== loadedFamily) {
    setLoadedFamily(family);
    setReviews([]);
    setLoading(true);
    setError(null);
  }

  useEffect(() => {
    if (!family) return;
    let active = true;
    fetch(`/api/reviews?productId=${encodeURIComponent(family)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load reviews');
        return res.json() as Promise<{ reviews: Review[] }>;
      })
      .then((data) => {
        if (!active) return;
        setReviews(data.reviews ?? []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load reviews');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [family]);

  const submitReview = useCallback(
    async (input: { name: string; rating: number; text: string }) => {
      if (!productId) return;
      const res = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, ...input }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? 'Failed to submit review');
      setReviews((prev) => [data.review as Review, ...prev]);
    },
    [productId],
  );

  const { average, count } = useMemo(() => {
    const count = reviews.length;
    const average = count === 0 ? 0 : Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10;
    return { average, count };
  }, [reviews]);

  return { reviews, average, count, loading, error, submitReview };
}

export function useReviewSummaries(productIds: string[]): Record<string, ReviewSummary> {
  const [summaries, setSummaries] = useState<Record<string, ReviewSummary>>({});
  const key = productIds.join(',');

  useEffect(() => {
    if (!key) return;
    let active = true;
    fetch(`/api/reviews?productIds=${encodeURIComponent(key)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load review summaries');
        return res.json() as Promise<{ summaries: Record<string, ReviewSummary> }>;
      })
      .then((data) => {
        if (active) setSummaries(data.summaries ?? {});
      })
      .catch(() => {
        // Non-critical — the Shop grid just renders without rating badges.
      });
    return () => {
      active = false;
    };
  }, [key]);

  return summaries;
}
