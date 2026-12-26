import { unstable_cache as nextCache } from 'next/cache.js'

/**
 * `unstable_cache` for every read of a site. Next (seen in 16.5) can answer `undefined`: a page that asks for the same read twice while a
 * publish retires it finds the second entry stale and waits for Next's own note of the first store, which carries no value. The page then
 * fails (`docs.map` of undefined, a 500). An `undefined` is read again here, past the cache.
 *
 * So a read that itself answers `undefined` (`docs[0]` of an unknown address) answers `null`: stored as `undefined`, it would be read a second
 * time on every visit, and its entry would not count as «no such document» (`handler.cjs`).
 */
export const cachedRead = <A extends unknown[], R>(
  read: (...args: A) => Promise<R>,
  ...rest: [keyParts?: string[], options?: { revalidate?: false | number; tags?: string[] }]
): ((...args: A) => Promise<R>) => {
  const found = async (...args: A) => ((await read(...args)) ?? null) as R
  // Next keys an entry by the source of the function it is handed: each read keeps its own.
  found.toString = () => String(read)
  const cached = nextCache(found as (...args: unknown[]) => Promise<R>, ...rest)
  return async (...args) => {
    const value = await cached(...args)
    return value === undefined ? found(...args) : value
  }
}
