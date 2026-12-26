import { unstable_cache as nextCache } from 'next/cache.js'

/**
 * `unstable_cache` for every read of a site. Next (seen in 16.5) can answer `undefined`: a page that asks for the same read twice while a
 * publish retires it finds the second entry stale and waits for Next's own note of the first store, which carries no value. The page then
 * fails (`docs.map` of undefined, a 500). An `undefined` is read again here, past the cache; so no read may mean `undefined` as an answer.
 */
export const cachedRead = <A extends unknown[], R>(
  read: (...args: A) => Promise<R>,
  ...rest: [keyParts?: string[], options?: { revalidate?: false | number; tags?: string[] }]
): ((...args: A) => Promise<R>) => {
  const cached = nextCache(read as (...args: unknown[]) => Promise<R>, ...rest)
  return async (...args) => {
    const value = await cached(...args)
    return value === undefined ? read(...args) : value
  }
}
