/**
 * Reviews belong to a drink, not a pack size: a review left on the single
 * Ginger Fizz also shows on the 2-, 3- and 6-pack, and the other way round.
 * Mixed packs (the Fizz & Tea duo and 4-pack) and equipment keep their own.
 * Shared by the API and the client (src/lib/reviewFamily.ts).
 */
const PACK = /^(ginger-(?:fizz|tea))-\d+pack$/;
const BASE = /^ginger-(?:fizz|tea)$/;
const PACK_SIZES = [2, 3, 6];

/** The id reviews are stored and grouped under. */
export function reviewFamily(productId: string): string {
  return productId.match(PACK)?.[1] ?? productId;
}

/** Every product id whose reviews make up this product's family. */
export function familyMembers(productId: string): string[] {
  const family = reviewFamily(productId);
  if (!BASE.test(family)) return [productId];
  const members = [family, ...PACK_SIZES.map((n) => `${family}-${n}pack`)];
  // A pack size added later still finds its own older reviews.
  return members.includes(productId) ? members : [...members, productId];
}
