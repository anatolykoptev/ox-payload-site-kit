/**
 * Where Next keeps stored pages and cached reads (`cacheHandler`, set by `withStoredPages`): its own file store, moved out of `.next/` to the
 * volume at `PAGE_CACHE_DIR`, so that it works with a read-only container root. Unset (a build, a laptop) it stays in Next's own folder.
 *
 * Each process starts empty, in a directory of its own: which tags were retired is known only in memory, so a page left by an earlier
 * process could be one an editor has since changed, and a page of an earlier build links to files this build does not have. So the
 * directory is this site's alone: everything in it is removed at start.
 *
 * An entry is dated by the request that made it, not by the moment it was written. Next dates it at the write, so a page that was being
 * built while an editor published counts as newer than that publish and keeps the text from before it for as long as it is stored.
 */
const { mkdirSync, readdirSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const FileStore = require('next/dist/server/lib/incremental-cache/file-system-cache').default
const { areTagsExpired, areTagsStale, tagsManifest } = require('next/dist/server/lib/incremental-cache/tags-manifest.external')

const root = process.env.PAGE_CACHE_DIR
const UNTIL = /(?:^|,)until_(\d+)(?=,|$)/g // UNTIL_TAG in lifetime.ts; store.spec.ts holds them together
const failed = (what, error) => console.error(`page cache: ${what} failed (${error?.code || error}); pages are kept in memory only`)

/**
 * How often a list tag (`posts_list`; the ones retired with `revalidateTag(tag, 'max')`) may retire what it marks. Every save of a document
 * rebuilds the site-wide lists behind every page, on the one thread: an import that saves a document every few seconds would leave readers
 * waiting. The first save retires at once, those that follow within this time share one more at its end. A document's own tag never waits.
 */
const LIST_EVERY = 5 * 60_000
/** By tag: when it last retired its entries, Next's mark of that moment, and whether its next time is already set. */
const lists = new Map()

/**
 * How many pages are built at once. There is one thread, and each page being built holds its own copy of the site-wide lists: dozens at once
 * fill the memory, and nobody is answered while they last. A page that is not stored waits its turn. A stale one does not: it is
 * handed out as it is and rebuilt when it is next asked for. A page that is ready never waits.
 */
const BUILDS = 3
/** Pages being built, each with the timer that gives its place back: `set` ends a build, a failed one may never come to it. */
const building = new Map()
const BUILD_MS = 10_000
const queue = []
const enter = (key) => {
  clearTimeout(building.get(key))
  building.set(key, setTimeout(leave, BUILD_MS, key).unref())
}
const leave = (key) => {
  clearTimeout(building.get(key))
  if (!building.delete(key) || building.size >= BUILDS) return
  const next = queue.shift()
  if (!next) return
  enter(next.key)
  next.go()
}
const turn = (key) => (building.size < BUILDS || building.has(key) ? enter(key) : new Promise((go) => queue.push({ go, key })))
const clock = () => performance.timeOrigin + performance.now()
/**
 * A read that found no document, or a page answered with anything but 200 (Next leaves the status out for a plain page): a missing address,
 * or a redirect, which a twin can give to any made-up address too («page N of a section»).
 */
const missing = (data) => (data?.kind === 'FETCH' ? (data.data.body ?? 'null') === 'null' : (data?.status ?? 200) !== 200)

/** This process's directory, or null when there is none to write to. */
function directory() {
  if (globalThis.__pageCacheDir === undefined) {
    globalThis.__pageCacheDir = null
    if (root) {
      try {
        const left = readdirSync(root)
        const own = join(root, `${Date.now()}-${process.pid}`, 'server')
        mkdirSync(own, { recursive: true })
        globalThis.__pageCacheDir = own
        // The container this one replaces may still be serving: a page it loses here it renders again.
        for (const name of left) rmSync(join(root, name), { force: true, recursive: true })
      } catch (error) {
        failed('start', error)
      }
    }
  }
  return globalThis.__pageCacheDir
}

const tagsOf = (entry, ctx) => {
  const header = entry.value?.headers?.['x-next-cache-tags']
  return typeof header === 'string' ? header.split(',') : [...(ctx?.tags || []), ...(ctx?.softTags || [])]
}

module.exports = class PageStore extends FileStore {
  constructor(ctx) {
    const own = directory()
    super(own ? { ...ctx, serverDistDir: own } : root ? { ...ctx, flushToDisk: false } : ctx)
    // Next makes one store object per request, and dates retired tags by this clock.
    this.asked = Math.floor(clock())
    // Next answers these from the store and rebuilds nothing.
    const headers = ctx._requestHeaders || {}
    this.prefetch = Boolean(headers['next-router-prefetch']) || headers.purpose === 'prefetch'
  }

  /**
   * The date travels in the two fields Next writes and reads back as they are. Next has checked the retired tags against its own date by now,
   * and past `revalidate` it does not check them again, so they are checked here against the corrected one.
   */
  async get(key, ctx) {
    // Reads kept in memory answer in the turn that asks, so a build went from its first read to its last without letting go of the one thread:
    // the stored page it had just handed to its reader, and everyone else, waited for all of it. Each read lets them pass.
    if (ctx && ctx.kind === 'FETCH') await new Promise((next) => setImmediate(next))
    const entry = await this.stored(key, ctx)
    if (!root || ctx.kind === 'FETCH') return entry
    const made = entry?.lastModified
    const past = (seconds) => typeof seconds === 'number' && made + seconds * 1000 < clock()
    const { expire, revalidate } = entry?.cacheControl || {}
    if (!entry || past(expire)) await turn(key)
    else if (past(revalidate) || areTagsStale(tagsOf(entry, ctx), made)) {
      if (building.size >= BUILDS) return { ...entry, lastModified: clock() }
      if (!this.prefetch) enter(key)
    }
    return entry
  }

  async stored(key, ctx) {
    const entry = await super.get(key, ctx)
    const asked = entry && (entry.cacheControl?.asked || entry.value?.asked)
    if (!asked) return entry
    const lastModified = Math.min(entry.lastModified, asked)
    return areTagsExpired(tagsOf(entry, ctx), lastModified) ? null : { ...entry, lastModified }
  }

  /** Whether a page or a document is stored for this key. A «no such document» kept in memory only is not one. */
  has(key, kind) {
    const kept = FileStore.memoryCache?.get(key)
    if (kept && !(kind === 'FETCH' && missing(kept.value))) return true
    const file = kind === 'FETCH' ? key : `${key}.${kind === 'APP_ROUTE' ? 'body' : 'html'}`
    return this.fs.existsSync(this.getFilePath(file, kind))
  }

  async set(key, data, ctx) {
    leave(key)
    // Anyone can ask for any address: a stored 404 or redirect per address would fill the disk, and so would the «no such document» read behind
    // it. But where a page or a document was stored, the new answer takes its place: dropped, the old one would be shown after every rebuild.
    const nothing = missing(data) && !this.has(key, data.kind)
    if (nothing && data.kind !== 'FETCH') return
    const { asked } = this
    if (data && data.kind === 'FETCH') {
      if (!nothing) return this.write(key, { ...data, asked }, ctx)
      if (FileStore.memoryCache) FileStore.memoryCache.set(key, { lastModified: asked, value: data })
      return
    }
    // A page that says until when it is right (`lifetime.ts`) is not shown after that, even once. When a render fails, Next puts
    // the old page back with a new date: past its moment it is not taken, or an ended offer would show for as long as renders fail.
    const life = ctx.cacheControl
    const tags = String(data?.headers?.['x-next-cache-tags'] || '')
    const left = Math.floor((Math.min(...[...tags.matchAll(UNTIL)].map((found) => found[1] * 1000)) - asked) / 1000)
    const cap = (seconds) => (typeof seconds === 'number' ? Math.min(seconds, left) : left)
    if (left <= 0) return
    const limit = life && left < Infinity ? { expire: cap(life.expire), revalidate: cap(life.revalidate) } : {}
    return this.write(key, data, life ? { ...ctx, cacheControl: { ...life, ...limit, asked } } : ctx)
  }

  /** Next has marked the tags by now for its other caches, in the one manifest all of them read: to wait is to put the earlier mark back. */
  async revalidateTag(tags, how) {
    const retire = async (tag) => {
      await super.revalidateTag(tag, how)
      if (root && (lists.has(tag) || how?.expire)) lists.set(tag, { at: performance.now(), mark: tagsManifest.get(tag) })
    }
    for (const tag of [tags].flat()) {
      const list = how?.expire && lists.get(tag)
      const left = list ? list.at + LIST_EVERY - performance.now() : 0
      if (left <= 0) {
        await retire(tag)
        continue
      }
      tagsManifest.set(tag, list.mark)
      if (list.waits) continue
      list.waits = true
      setTimeout(retire, left, tag).unref()
    }
  }

  async write(...entry) {
    try {
      await super.set(...entry)
    } catch (error) {
      failed('write', error)
    }
  }
}
