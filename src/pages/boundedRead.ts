import { cachedRead, Unstored } from './cachedRead.js'
import { sharedRead } from './sharedRead.js'

// Next refuses a data-cache entry over 2 MB; a refused set surfaces as an unhandled rejection after the request. Stay well under it.
const CACHE_ENTRY_LIMIT = 1_500_000

/**
 * `unstable_cache` that never hands Next an entry it would reject. An entry over the limit is not stored: the read is returned as is
 * (uncached) and the miss is logged loudly, so the cache cannot fail silently on growing content. Pages that miss together share the read
 * (`sharedRead`): the site-wide lists behind them are what every page rebuilt after a publish asks for at once.
 */
export function boundedRead<A extends unknown[], R>(
  read: (...args: A) => Promise<R>,
  keys: string[],
  options: { revalidate: number; tags: string[] },
): (...args: A) => Promise<R> {
  const shared = sharedRead(read)
  return cachedRead(
    async (...args: A) => {
      const value = await shared(...args)
      const bytes = Buffer.byteLength(JSON.stringify(value) ?? '')
      if (bytes <= CACHE_ENTRY_LIMIT) return value
      const reason = `cache entry ${keys.join(':')} is ${bytes} bytes, over ${CACHE_ENTRY_LIMIT}`
      console.error(`${reason}: served uncached, shrink the projection`)
      throw new Unstored(reason, value)
    },
    keys,
    options,
  )
}
