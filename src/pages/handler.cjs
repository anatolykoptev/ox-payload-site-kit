/**
 * Where Next keeps stored pages and cached reads (`cacheHandler`, set by `withStoredPages`): its own file store, moved out of `.next/` to the
 * volume at `PAGE_CACHE_DIR`, so that it works with a read-only container root. Unset (a build, a laptop) it stays in Next's own folder.
 *
 * Each process starts empty, in a directory of its own: a page of an earlier build links to files this build does not have, and may be one an
 * editor has since changed. The version being replaced may go on serving for minutes while the new one draws its pages, so each leaves the
 * other its store, and tells it which tags it retired: an edit reaches only the process that saved it. The volume is this site's alone:
 * whatever no process keeps alive is removed.
 *
 * An entry is dated by the request that made it, not by the moment it was written. Next dates it at the write, so a page that was being
 * built while an editor published counts as newer than that publish and keeps the text from before it for as long as it is stored.
 */
const {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rm,
  statSync,
  utimesSync,
} = require('node:fs')
const { basename, join } = require('node:path')
const FileStore = require('next/dist/server/lib/incremental-cache/file-system-cache').default
const { areTagsExpired, areTagsStale, tagsManifest } = require('next/dist/server/lib/incremental-cache/tags-manifest.external')

const root = process.env.PAGE_CACHE_DIR
const UNTIL = /(?:^|,)until_(\d+)(?:_(\d+))?(?=,|$)/g // UNTIL_TAG in lifetime.ts; store.spec.ts holds them together
const failed = (what, error) => console.error(`page cache: ${what} failed (${error?.code || error})`)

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

const BEAT_MS = 1000
/** A living process dates its directory at every beat. One silent for this long is gone. */
const GONE_MS = 5 * 60_000
/** By neighbour: how many bytes of its list of retired tags have been taken over. */
const heard = new Map()
let last = Date.now()
const attempt = (what, act) => {
  try {
    act()
  } catch (error) {
    failed(what, error)
  }
}
function beat(name) {
  const now = new Date()
  // After a pause of the whole machine every neighbour looks silent: they get a beat to show themselves.
  const woke = now - last > GONE_MS / 2
  last = +now
  attempt('dating this store', () => {
    // Removed while this process was paused: it starts anew, and the others read its list from the start.
    if (!existsSync(join(root, name))) for (const dir of ['', 'server']) mkdirSync(join(root, name, dir))
    utimesSync(join(root, name), now, now)
  })
  attempt('looking at the stores beside this one', () => {
    for (const other of readdirSync(root)) if (other !== name) attempt(`listening to ${other}`, () => listen(other, now, woke))
  })
}
function listen(other, now, woke) {
  const dir = join(root, other)
  const seen = (path) => statSync(path, { throwIfNoEntry: false })
  if (now - seen(dir)?.mtimeMs > GONE_MS) {
    if (!woke) rm(dir, { force: true, recursive: true }, () => heard.delete(other))
    return
  }
  const list = join(dir, 'server', 'retired')
  const size = seen(list)?.size || 0
  const from = heard.get(other) > size ? 0 : heard.get(other) || 0
  if (size === from) return
  const bytes = Buffer.alloc(size - from)
  const file = openSync(list, 'r')
  try {
    readSync(file, bytes, 0, bytes.length, from)
  } finally {
    closeSync(file)
  }
  // A line still being written has no end yet: it waits for the next beat.
  const whole = bytes.lastIndexOf('\n') + 1
  heard.set(other, from + whole)
  /** By tag, once for all the times it was told: at once wins over «when it is next asked for». */
  const told = new Map()
  for (const line of bytes.toString('utf8', 0, whole).split('\n').filter(Boolean)) {
    attempt('reading a retired tag', () => {
      const [tag, how] = JSON.parse(line)
      if (!told.has(tag) || !how?.expire) told.set(tag, how || undefined)
    })
  }
  // Dated by this process's own clock, which dates its pages too. What it hears it does not tell: everyone reads everyone.
  for (const [tag, how] of told) PageStore.prototype.retire(tag, how)
}
/** At the moment of the edit, also when this process waits with it: each paces its own lists, and this one may stop before its time comes. */
function tell(tag, how) {
  const own = directory()
  // The first line end closes a line cut short by a full volume.
  if (own) attempt('writing a retired tag', () => appendFileSync(join(own, 'retired'), `\n${JSON.stringify([tag, how])}\n`))
}

/** This process's directory, or null when there is none to write to. */
function directory() {
  if (globalThis.__pageCacheDir === undefined) {
    globalThis.__pageCacheDir = null
    if (root) {
      attempt('start', () => {
        // A name nobody has, and no volume made up where none is mounted.
        const made = mkdtempSync(join(root, `${Date.now()}-`))
        mkdirSync(join(made, 'server'))
        globalThis.__pageCacheDir = join(made, 'server')
        beat(basename(made))
        setInterval(beat, BEAT_MS, basename(made)).unref()
      })
    }
  }
  return globalThis.__pageCacheDir
}

const tagsOf = (entry, ctx) => {
  const header = entry.value?.headers?.['x-next-cache-tags']
  return typeof header === 'string' ? header.split(',') : [...(ctx?.tags || []), ...(ctx?.softTags || [])]
}

class PageStore extends FileStore {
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
    // A page that says until when it is right (`lifetime.ts`) is not shown after that, or only as late as it allows. When a render fails,
    // Next puts the old page back with a new date: past its moment it is not taken, or an ended offer would show for as long as renders fail.
    const life = ctx.cacheControl
    const tags = String(data?.headers?.['x-next-cache-tags'] || '')
    const moments = [...tags.matchAll(UNTIL)].map(([, at, late = 0]) => ({ end: +at + +late, right: +at }))
    const until = (what) => Math.floor(Math.min(...moments.map((moment) => moment[what])) - asked / 1000)
    const left = until('right')
    const cap = (seconds, most) => (typeof seconds === 'number' ? Math.min(seconds, most) : most)
    if (left <= 0) return
    const limit = life && left < Infinity ? { expire: cap(life.expire, until('end')), revalidate: cap(life.revalidate, left) } : {}
    return this.write(key, data, life ? { ...ctx, cacheControl: { ...life, ...limit, asked } } : ctx)
  }

  async revalidateTag(tags, how) {
    for (const tag of [tags].flat()) {
      tell(tag, how)
      this.retire(tag, how)
    }
  }

  /** Next has marked the tags by now for its other caches, in the one manifest all of them read: to wait is to put the earlier mark back. */
  retire(tag, how) {
    const now = () => {
      // Marks the tag before it returns; the promise carries nothing.
      super.revalidateTag(tag, how)
      if (root && (lists.has(tag) || how?.expire)) lists.set(tag, { at: performance.now(), mark: tagsManifest.get(tag) })
    }
    const list = how?.expire && lists.get(tag)
    const left = list ? list.at + LIST_EVERY - performance.now() : 0
    if (left <= 0) return now()
    tagsManifest.set(tag, list.mark)
    if (list.waits) return
    list.waits = true
    setTimeout(now, left).unref()
  }

  async write(...entry) {
    try {
      await super.set(...entry)
    } catch (error) {
      failed('write', error)
    }
  }
}

module.exports = PageStore
