import { unstable_cache as nextCache } from 'next/cache.js'

/** How long a page drawn without one of its reads may be served: it is right again by itself soon after the source is. */
const FAILED_SECONDS = 300

/**
 * The page being drawn lacks something because a read failed: it is rendered again in five minutes, not at the end of its usual life. The reads
 * here call it themselves; call it where you catch a failure of your own. Outside a page (a script) it does nothing.
 */
export const pageFailed = async (): Promise<void> => {
  await nextCache(async () => 0, ['page-failed'], { revalidate: FAILED_SECONDS })().catch(() => 0)
}

/** Thrown by a read that has its answer and must not have it stored: whoever asked gets the answer, and nothing has failed. */
export class Unstored<R> extends Error {
  constructor(
    reason: string,
    readonly answer: R,
  ) {
    super(reason)
    this.name = 'Unstored'
  }
}

/**
 * `unstable_cache` for every read of a site, with two of its answers put right.
 *
 * A read that fails. Whoever asked may catch the error and draw the page without the data, and Next itself catches it where it still has the
 * older answer: it hands that one out. Either way the page would be stored for its whole life, a day of it for one lost connection. Here it is
 * marked (`pageFailed`), whoever caught the error.
 *
 * `undefined`, which Next (seen in 16.5) can answer: a page that asks for the same read twice while a publish retires it finds the second entry
 * stale and waits for Next's own note of the first store, which carries no value. The page then fails (`docs.map` of undefined, a 500). An
 * `undefined` is read again here, past the cache. So a read that itself answers `undefined` (`docs[0]` of an unknown address) answers `null`:
 * stored as `undefined`, it would be read a second time on every visit, and its entry would not count as «no such document» (`handler.cjs`).
 */
export const cachedRead =
  <A extends unknown[], R>(
    read: (...args: A) => Promise<R>,
    ...rest: [keyParts?: string[], options?: { revalidate?: false | number; tags?: string[] }]
  ): ((...args: A) => Promise<R>) =>
  async (...args) => {
    let failure: unknown
    const found = async (...given: A) => {
      try {
        return ((await read(...given)) ?? null) as R
      } catch (error) {
        failure = error ?? new Error('failed')
        throw error
      }
    }
    // Next keys an entry by the source of the function it is handed: each read keeps its own.
    found.toString = () => String(read)
    try {
      const value = await nextCache(found as (...given: unknown[]) => Promise<R>, ...rest)(...args)
      if (failure instanceof Unstored) return failure.answer as R
      return value === undefined ? await found(...args) : value
    } catch (error) {
      if (error instanceof Unstored) return error.answer as R
      throw error
    } finally {
      if (failure && !(failure instanceof Unstored)) await pageFailed()
    }
  }

/**
 * A part of a page that the page can do without: the shelf below the article, the name of the nearest station. When its read fails, the page is
 * drawn without it (`fallback`), the log says so once, and the page is soon drawn again. A plain `payload.find` needs this most: a `catch` of
 * your own leaves the page without the part for its whole life.
 *
 * For a read alone: `notFound()` and `redirect()` are errors too, and would be caught here. Not inside a cached read: its answer would be stored with the part missing. Let the read fail there and take the optional read of it.
 */
export async function optionalRead<T, F = undefined>(name: string, read: () => Promise<T>, fallback?: F): Promise<F | T> {
  try {
    return await read()
  } catch (error) {
    console.error(`${name}: failed, the page is drawn without it:`, error instanceof Error ? error.message : error)
    await pageFailed()
    return fallback as F
  }
}
