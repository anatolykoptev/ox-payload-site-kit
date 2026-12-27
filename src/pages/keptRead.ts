import { cachedRead, pageFailed, Unstored } from './cachedRead.js'
import { sharedRead } from './sharedRead.js'

type Kept = { began: number; value: unknown }
/** One shelf for the process: a route and its stored twin load this file from different bundles. */
const shelf = globalThis as { __keptReads?: Map<string, Kept> }

/** Outside production a reader that changes the shared list fails at once, not in another page. */
function frozen(value: unknown): unknown {
  if (process.env.NODE_ENV === 'production' || !value || typeof value !== 'object' || Object.isFrozen(value)) return value
  Object.freeze(value)
  Object.values(value).forEach(frozen)
  return value
}

/**
 * `unstable_cache` for a list of the whole site, which every page reads. Next keeps an answer as text and parses it for each page that asks:
 * a few lists of a megabyte take a noticeable share of the one thread, and a copy in memory for every page being built. Here Next keeps only
 * a mark. So it still decides when the list is stale, and the tags retire it as before; the list itself is in memory once and shared, so
 * NOBODY MAY CHANGE IT: copy a row before writing to it, and sort a copy. The only arguments are flags: a list per set of ids would never
 * leave the memory.
 */
export function keptRead<A extends boolean[], R>(
  read: (...args: A) => Promise<R>,
  keys: string[],
  options: { revalidate: number; tags: string[] },
): (...args: A) => Promise<R> {
  shelf.__keptReads ??= new Map()
  const lists = shelf.__keptReads
  const nameOf = (args: A) => JSON.stringify([keys, args])
  const shared = sharedRead(read)
  const fill = async (...args: A): Promise<R> => {
    const name = nameOf(args)
    const began = performance.now()
    const value = frozen(await shared(...args)) as R
    // A slow read that began before another one finished must not put the older rows back.
    if ((lists.get(name)?.began ?? 0) > began) return value
    lists.set(name, { began, value })
    return value
  }
  const mark = cachedRead(
    async (...args: A): Promise<true | { answer: R }> => {
      await fill(...args).catch((error) => {
        // Told apart from the mark, and from an older list that is still in memory.
        throw error instanceof Unstored ? new Unstored(error.message, { answer: error.answer as R }) : error
      })
      return true
    },
    keys,
    options,
  )
  return async (...args) => {
    const marked = await mark(...args)
    if (marked !== true) return marked.answer
    const kept = lists.get(nameOf(args))
    if (kept) return kept.value as R
    // Next remembers the list and this process does not: read past the cache, so a failure is marked here.
    return fill(...args).catch(async (error) => {
      if (error instanceof Unstored) return error.answer as R
      await pageFailed()
      throw error
    })
  }
}
