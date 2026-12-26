import { cachedRead } from './cachedRead.js'
import { sharedRead } from './sharedRead.js'

// Next refuses a data-cache entry over 2 MB; a refused set surfaces as an unhandled rejection after the request. Stay well under it.
const CACHE_ENTRY_LIMIT = 1_500_000

class Oversize<R> extends Error {
  constructor(
    key: string,
    bytes: number,
    readonly value: R,
  ) {
    super(`cache entry ${key} is ${bytes} bytes, over ${CACHE_ENTRY_LIMIT}`)
    this.name = 'Oversize'
  }
}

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
  const cached = cachedRead(
    async (...args: A) => {
      const value = await shared(...args)
      const bytes = Buffer.byteLength(JSON.stringify(value) ?? '')
      if (bytes > CACHE_ENTRY_LIMIT) throw new Oversize(keys.join(':'), bytes, value)
      return value
    },
    keys,
    options,
  )
  return async (...args: A) => {
    try {
      return await cached(...args)
    } catch (error) {
      if (!(error instanceof Oversize)) throw error
      console.error(`${error.message}: served uncached, shrink the projection`)
      return error.value as R
    }
  }
}
