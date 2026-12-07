import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'crypto';
import { rateLimit, getClientIp } from '../rateLimit.js';
import { getFamilyReviews, addReview, deleteReview, type Review } from '../reviews.js';
import { familyMembers, reviewFamily } from '../reviewFamily.js';
import { isAdminAuthorized } from '../adminAuth.js';
import { captureServerEvent, anonymousId } from '../posthog.js';
import { str } from '../input.js';

function summarize(reviews: Review[]) {
  const count = reviews.length;
  const average = count === 0 ? 0 : Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / count) * 10) / 10;
  return { average, count };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'GET') {
    const productIdsParam = str(req.query.productIds).trim();
    if (productIdsParam) {
      const ids = productIdsParam.split(',').map((id) => id.trim()).filter(Boolean);
      const reviewLists = await Promise.all(ids.map((id) => getFamilyReviews(id)));
      const summaries: Record<string, { average: number; count: number }> = {};
      ids.forEach((id, i) => {
        summaries[id] = summarize(reviewLists[i]);
      });
      res.status(200).json({ summaries });
      return;
    }

    const productId = str(req.query.productId).trim();
    if (!productId) {
      res.status(400).json({ error: 'Product ID is required.' });
      return;
    }
    const reviews = await getFamilyReviews(productId);
    res.status(200).json({ reviews, ...summarize(reviews) });
    return;
  }

  if (req.method === 'POST') {
    const { allowed } = await rateLimit({
      key: `review:${getClientIp(req)}`,
      limit: 5,
      windowSeconds: 3600,
    });
    if (!allowed) {
      res.status(429).json({ error: 'Too many requests. Please try again later.' });
      return;
    }

    const productId = str(req.body?.productId).trim();
    const name = str(req.body?.name).trim();
    const rating = req.body?.rating;
    const text = str(req.body?.text).trim();

    if (!productId) {
      res.status(400).json({ error: 'Product ID is required.' });
      return;
    }
    if (!name || name.length > 60) {
      res.status(400).json({ error: name ? 'Name is too long.' : 'Please enter your name.' });
      return;
    }
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be between 1 and 5.' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'Please write your review.' });
      return;
    }
    if (text.length > 1000) {
      res.status(400).json({ error: 'Review is too long.' });
      return;
    }

    const review: Review = {
      id: randomUUID(),
      productId,
      name,
      rating,
      text,
      createdAt: new Date().toISOString(),
    };

    try {
      // Stored under the drink, so every pack size shows it.
      await addReview(reviewFamily(productId), review);
    } catch (err) {
      console.error('Failed to save review:', err);
      res.status(500).json({ error: 'Failed to save review. Please try again.' });
      return;
    }

    await captureServerEvent('review_submitted', anonymousId(req, 'reviewer'), {
      product_id: productId,
      rating,
      review_length: text.length,
      has_name: Boolean(name),
    });
    res.status(200).json({ review });
    return;
  }

  if (req.method === 'DELETE') {
    if (!(await isAdminAuthorized(req))) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const productId = str(req.query.productId).trim();
    const reviewId = str(req.query.reviewId).trim();
    if (!productId || !reviewId) {
      res.status(400).json({ error: 'productId and reviewId are required.' });
      return;
    }

    let deleted = false;
    for (const id of familyMembers(productId)) {
      if (await deleteReview(id, reviewId)) { deleted = true; break; }
    }
    if (!deleted) {
      res.status(404).json({ error: 'Review not found.' });
      return;
    }
    res.status(200).json({ deleted: true });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
