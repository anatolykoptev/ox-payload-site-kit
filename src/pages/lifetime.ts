import { cachedRead } from './cachedRead.js'

/**
 * How long this page may be served before Next renders it again behind the visitor's back. A stored page lives as long as the
 * shortest-lived cached read it made, so a page that depends on the clock or on data with no publish hook says so with this. A change in the
 * CMS does not wait for it: the hooks retire the page's tags at once.
 */
export const pageLifetime = (seconds: number): Promise<number> =>
  cachedRead(async () => seconds, ['page-lifetime', String(seconds)], { revalidate: seconds })()

/** Puts tags on the stored page for reads that carry none of their own (a plain `payload.find`). */
export const pageTags = (tags: string[]): Promise<number> => cachedRead(async () => 0, ['page-tags', ...tags], { tags })()

/** The start of the tag that carries the moment and `late` (`until_<seconds>_<late>`); `handler.cjs` reads it, `store.spec.ts` holds them together. */
export const UNTIL_TAG = 'until_'

/** `Infinity` is a fair answer to «how late», and no number the handler can read. */
const YEAR = 365 * 86_400

/**
 * After `moment` the stored page is wrong (an event is over, an offer has ended), so it is not shown even once: the next visitor waits for a
 * new one. Every other page may be shown once past its lifetime while it is rendered anew, so most readers never wait. Take the moment from
 * the same clock reading the page chose its content by.
 *
 * `late`: for so many seconds more the page may be handed out while a new one is drawn behind the visitor's back. For a moment that many
 * pages share (the end of the day): otherwise all their visitors wait at once for the one thread that draws them.
 */
export const pageUntil = (moment: Date, late = 0): Promise<number> =>
  pageTags([UNTIL_TAG + Math.floor(moment.getTime() / 1000) + (late > 0 ? `_${Math.floor(Math.min(late, YEAR))}` : '')])
