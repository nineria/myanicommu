import "server-only";

import { revalidateTag, unstable_cache } from "next/cache";
import superjson from "superjson";

/** Tag shared by every cached public read; bust it from any mutation that changes them. */
export const PUBLIC_TAG = "public";

/**
 * Caches a public (user-independent) DB read so repeat views don't wake Neon.
 * unstable_cache JSON-encodes results, which would turn Dates into strings, so
 * values round-trip through superjson.
 */
export function cached<A extends unknown[], R>(
  key: string,
  fn: (...args: A) => Promise<R>,
  revalidate = 300,
) {
  const inner = unstable_cache(
    async (...args: A) => superjson.stringify(await fn(...args)),
    [key],
    { revalidate, tags: [PUBLIC_TAG] },
  );
  return async (...args: A) => superjson.parse<R>(await inner(...args));
}

export const bustPublicCache = () => revalidateTag(PUBLIC_TAG, { expire: 0 });
