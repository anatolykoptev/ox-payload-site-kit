import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { pageUntil, UNTIL_TAG } from '../../src/pages/index.js'

/**
 * `handler.cjs` over Next's real file store. The first case is the race it exists for: a page read the old rows, an editor published,
 * the page was written. Mutation: return the entry from `get` as it is, or with the date alone corrected -> both halves of the first case RED; store a 404 ->
 * the second RED; keep an earlier process's directory -> the third RED; answer a read in the turn that asks -> «lets the others pass» RED.
 */
const load = createRequire(import.meta.url)
const handler = join(process.cwd(), 'src/pages/handler.cjs')
const page = (status = 200) => ({
  headers: { 'x-next-cache-tags': 'pages_a,posts_list' },
  html: '<p>',
  kind: 'APP_PAGE',
  rscData: Buffer.from('r'),
  status,
})
const as = { cacheControl: { expire: 86_400, revalidate: 3600 }, isFallback: false, kind: 'APP_PAGE' }
let root: string

// The tag is written by `pageUntil`, through the cache Next gives a page; the handler reads it back from the page's headers.
const tagged_ = vi.hoisted(() => [] as string[])
vi.mock('next/cache.js', () => ({
  unstable_cache: (read: () => unknown, _keys: string[], options: { tags?: string[] }) => () => {
    tagged_.push(...(options.tags ?? []))
    return read()
  },
}))

type Store = {
  get(key: string, ctx: object): Promise<unknown>
  revalidateTag(tags: string[], how?: object): Promise<void>
  set(key: string, data: object, ctx: object): Promise<void>
}
const open = (memory: number, serverDistDir = '/nowhere'): Store =>
  new (load(handler))({
    flushToDisk: true,
    fs: load('next/dist/server/lib/node-fs-methods').nodeFs,
    maxMemoryCacheSize: memory,
    revalidatedTags: [],
    serverDistDir,
  })
const expired = (entry: { lastModified: number }) =>
  load('next/dist/server/lib/incremental-cache/tags-manifest.external').areTagsExpired(['pages_a'], entry.lastModified) as boolean

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'page-store-'))
  vi.stubEnv('PAGE_CACHE_DIR', root)
  delete (globalThis as { __pageCacheDir?: unknown }).__pageCacheDir
  delete load.cache[load.resolve(handler)]
  load('next/dist/server/lib/incremental-cache/file-system-cache').default.memoryCache = undefined
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { force: true, recursive: true })
})

describe('the store of ready pages', () => {
  it.each([
    ['memory', 1_000_000],
    ['disk', 0],
  ])('retires a page that was being built when its document was published (%s)', async (_where, memory) => {
    const request = open(memory)
    await new Promise((r) => setTimeout(r, 15))
    await open(memory).revalidateTag(['pages_a'], { expire: 0 })
    await new Promise((r) => setTimeout(r, 15))
    await request.set('/ready/a', page(), as)
    // Nothing at all, not an entry with an old date: past `revalidate` Next shows an entry without looking at its tags.
    expect(await open(memory).get('/ready/a', as)).toBeNull()

    await open(memory).set('/ready/a', page(), as)
    const next = (await open(memory).get('/ready/a', as)) as { lastModified: number }
    expect(next.lastModified).toBeGreaterThan(0)
    expect(expired(next)).toBe(false)
  })

  // `updateTag`, which a server action calls, retires with no profile: a stored page tagged by a read of its comments, must go too.
  it('retires a stored page at once for a Server Action’s updateTag', async () => {
    const tagged = { ...page(), headers: { 'x-next-cache-tags': 'pages_a,comments:7' } }
    await open(0).set('/ready/posts/a', tagged, as)
    expect(await open(0).get('/ready/posts/a', as)).not.toBeNull()
    await new Promise((r) => setTimeout(r, 15))
    await open(0).revalidateTag(['comments:7'])
    expect(await open(0).get('/ready/posts/a', as)).toBeNull()
  })

  it('retires a read that was under way when its document was published', async () => {
    const read = { data: { body: '{}', headers: {}, url: '' }, kind: 'FETCH', revalidate: 3600 }
    const how = { fetchCache: true, kind: 'FETCH', tags: ['pages_read'] }
    const request = open(0)
    await new Promise((r) => setTimeout(r, 15))
    await open(0).revalidateTag(['pages_read'], { expire: 0 })
    await new Promise((r) => setTimeout(r, 15))
    await request.set('read-a', read, how)
    expect(await open(0).get('read-a', how)).toBeNull()
    await open(0).set('read-a', read, how)
    expect(await open(0).get('read-a', how)).toMatchObject({ value: { data: { body: '{}' } } })
  })

  // Through Next's own `executeRevalidates`: it marks the tag in its built-in cache too, past this store, and both read one manifest.
  // Mutation: drop `revalidateTag` from the store, or its `tagsManifest.set` -> the second save retires at once, RED; drop the timer -> no second time, RED.
  it('retires the lists once for a run of saves: at the first one, and once more five minutes later', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout'] })
    try {
      const { areTagsExpired, areTagsStale } = load('next/dist/server/lib/incremental-cache/tags-manifest.external')
      const now = () => performance.timeOrigin + performance.now()
      load('next/dist/server/use-cache/handlers').initializeCacheHandlers(1_000_000)
      const publish = (tag: string, profile: unknown) =>
        load('next/dist/server/revalidation-utils').executeRevalidates({
          cacheLifeProfiles: { max: { expire: 31_536_000 } },
          incrementalCache: open(0),
          pendingRevalidatedTags: [{ profile, tag }],
        })
      const save = () => publish('run_list', 'max')
      const start = now()
      await vi.advanceTimersByTimeAsync(10)
      await save()
      expect(areTagsStale(['run_list'], start)).toBe(true)

      const rebuilt = now() + 5
      for (let i = 0; i < 20; i++) {
        await vi.advanceTimersByTimeAsync(10_000)
        await save()
      }
      expect(areTagsStale(['run_list'], rebuilt)).toBe(false)
      // A document's own tag never waits for the lists.
      await publish('run_card', { expire: 0 })
      await vi.advanceTimersByTimeAsync(1)
      expect(areTagsExpired(['run_card'], rebuilt)).toBe(true)

      await vi.advanceTimersByTimeAsync(100_000)
      expect(areTagsStale(['run_list'], rebuilt)).toBe(true)
      // Nobody saved since: no third time.
      const last = now()
      await vi.advanceTimersByTimeAsync(600_000)
      expect(areTagsStale(['run_list'], last)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets the others pass at every read a build makes, those kept in memory too', async () => {
    const [read, how] = [
      { data: { body: '{}', headers: {}, url: '' }, kind: 'FETCH', revalidate: 3600 },
      { fetchCache: true, kind: 'FETCH', tags: ['pages_read'] },
    ]
    const build = open(1_000_000)
    await build.set('read', read, how)
    let passed = 0
    for (const turn of [1, 2, 3]) {
      setImmediate(() => passed++)
      expect(await build.get('read', how)).not.toBeNull()
      expect(passed).toBe(turn)
    }
  })

  // A save marks every page, and a crawl then has them all built at once. Through Next's own reading of the entry, which decides.
  // Mutation: hand a stale page out as it is only when none is free -> the fourth page RED; no `leave` in `set` -> the second row RED;
  // let a prefetch take a place -> the third page RED; no `turn`, or `turn` before a ready page -> «waits its turn» RED.
  describe('three pages are built at a time', () => {
    const life = { ...as, route: { kind: 'APP_PAGE', sourceRoute: '/ready/[slug]/page' } }
    const next = (requestHeaders = {}) => {
      const { IncrementalCache } = load('next/dist/server/lib/incremental-cache')
      const prerenderManifest = { dynamicRoutes: {}, notFoundRoutes: [], routes: {} }
      return new IncrementalCache({
        CurCacheHandler: load(handler),
        dev: false,
        flushToDisk: true,
        fs: load('next/dist/server/lib/node-fs-methods').nodeFs,
        maxMemoryCacheSize: 0,
        minimalMode: false,
        prerenderManifest,
        previewProps: { previewModeId: 'x' },
        requestHeaders,
        serverDistDir: '/nowhere',
      })
    }
    const store = (name: string, data: object = page()) => next().set(`/ready/${name}`, data, life)
    const state = async (name: string, headers = {}) =>
      ((await next(headers).get(`/ready/${name}`, life)) as { isStale?: unknown } | null)?.isStale
    const pause = () => new Promise((r) => setTimeout(r, 15))

    it('a stale one beyond them is shown as it is', async () => {
      for (const name of ['1', '2', '3', '4', '5']) await store(name)
      expect(await state('1')).toBe(undefined)
      await pause()
      await open(0).revalidateTag(['posts_list'], { expire: 86_400 })
      await pause()
      expect([
        await state('5', { 'next-router-prefetch': '1' }),
        await state('1'),
        await state('2'),
        await state('3'),
        await state('4'),
      ]).toEqual([true, true, true, true, undefined])
      await store('1')
      expect([await state('1'), await state('4'), await state('5')]).toEqual([undefined, true, undefined])
    })

    it('a missing one waits its turn, a ready one does not', async () => {
      await store('ready')
      await next().set('/ready/old', page(), { ...life, cacheControl: { expire: 0.01, revalidate: 0.01 } })
      await pause()
      const order: string[] = []
      const ask = (name: string) => state(name).then((stale) => void order.push(`${name} ${stale}`))
      for (const name of ['1', '2', '3']) await ask(name)
      const waiting: Promise<void>[] = []
      for (const name of ['4', 'old', '5']) {
        waiting.push(ask(name))
        await pause()
      }
      await ask('ready')
      expect(order).toEqual(['1 undefined', '2 undefined', '3 undefined', 'ready undefined'])
      // A missing address ends its build too, and gives its place to the first who waits.
      await store('2', page(404))
      await pause()
      expect(order.slice(4)).toEqual(['4 undefined'])
      // Past its `expire` a page is not shown even then: its reader waits for a new one.
      await store('1')
      await store('3')
      await Promise.all(waiting)
      expect(order.slice(5).sort()).toEqual(['5 undefined', 'old -1'])
    })

    it('a build that failed gives its place back', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        await Promise.all(['1', '2', '3'].map((name) => state(name)))
        const went = vi.fn()
        const waiting = state('4').then(went)
        await vi.advanceTimersByTimeAsync(9000)
        expect(went).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1500)
        await waiting
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('does not store a missing address', async () => {
    await open(0).set('/ready/none', page(404), as)
    expect(await open(0).get('/ready/none', as)).toBeNull()
  })

  // Mutation: drop every 404 and keep every «no such document» read off the disk -> both cases RED.
  it.each([
    ['memory', 1_000_000, ''],
    ['disk', 0, ''],
    // No volume: what replaced a page is in memory alone, and has to be replaceable there.
    ['memory only', 1_000_000, 'not-mounted'],
  ])('shows a deleted page as gone, not the text it had (%s)', async (_where, memory, dir) => {
    vi.stubEnv('PAGE_CACHE_DIR', join(root, dir))
    delete load.cache[load.resolve(handler)]
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ask = () => open(memory).get('/ready/gone', as) as Promise<{ lastModified: number; value: { status: number } }>
    const stale = (entry: { lastModified: number }) =>
      load('next/dist/server/lib/incremental-cache/tags-manifest.external').areTagsStale(
        ['posts_list', 'pages_a'],
        entry.lastModified,
      ) as boolean
    await open(memory).set('/ready/gone', page(), as)
    await new Promise((r) => setTimeout(r, 15))
    await open(memory).revalidateTag(['posts_list'], { expire: 86_400 })
    await new Promise((r) => setTimeout(r, 15))
    const served: number[] = []
    let rebuilds = 0
    for (const _round of [1, 2, 3]) {
      const request = open(memory)
      const entry = (await request.get('/ready/gone', as)) as Awaited<ReturnType<typeof ask>>
      served.push(entry.value.status)
      if (!stale(entry)) continue
      rebuilds++
      await request.set('/ready/gone', page(404), as)
      await new Promise((r) => setTimeout(r, 15))
    }
    // The old page once more, as with any list change; then the 404, which is not rebuilt again.
    expect([served, rebuilds]).toEqual([[200, 404, 404], 1])
    // And a 404 that replaced a page is replaced in turn, not left stale.
    await open(memory).revalidateTag(['pages_a'], { expire: 86_400 })
    await new Promise((r) => setTimeout(r, 15))
    const again = open(memory)
    await again.set('/ready/gone', page(404), as)
    expect(stale(await ask())).toBe(false)
    log.mockRestore()
  })

  it.each([
    ['memory', 1_000_000],
    ['disk', 0],
  ])('answers «no such document» for a document that was deleted (%s)', async (_where, memory) => {
    const read = (body?: string) => ({ data: { body, headers: {}, url: '' }, kind: 'FETCH', revalidate: 3600 })
    const how = { fetchCache: true, kind: 'FETCH', tags: ['posts_one'] }
    for (const gone of ['null', undefined]) {
      await open(memory).set(`read-${gone}`, read('{}'), how)
      await open(memory).set(`read-${gone}`, read(gone), how)
      const entry = (await open(memory).get(`read-${gone}`, how)) as { value: { data: { body?: string } } }
      expect(entry.value.data.body).toBe(gone)
    }
  })

  // Through Next's own `IncrementalCache`, which makes the storage key and hands the status over. Mutations: keep a redirect (drop only 404)
  // -> the first two cases RED; take no status for «not 200» -> «a plain page» RED; `leave` after the early return in `set` -> «lets go» RED.
  describe('an answer that is not a page', () => {
    const life = { ...as, route: { kind: 'APP_PAGE', sourceRoute: '/ready/[slug]/page' } }
    const next = () => {
      const { IncrementalCache } = load('next/dist/server/lib/incremental-cache')
      const prerenderManifest = { dynamicRoutes: {}, notFoundRoutes: [], routes: {} }
      return new IncrementalCache({
        CurCacheHandler: load(handler),
        dev: false,
        flushToDisk: true,
        fs: load('next/dist/server/lib/node-fs-methods').nodeFs,
        maxMemoryCacheSize: 0,
        minimalMode: false,
        prerenderManifest,
        previewProps: { previewModeId: 'x' },
        requestHeaders: {},
        serverDistDir: '/nowhere',
      })
    }
    const files = () => readdirSync(root, { recursive: true }).filter((name) => String(name).endsWith('.html'))

    it.each([307, 308, 404])('%i for a made-up address is not stored', async (status) => {
      await next().set('/ready/section/99', page(status), life)
      expect(await next().get('/ready/section/99', life)).toBeNull()
      expect(files()).toEqual([])
    })

    it.each([200, undefined])('a plain page is stored (status %s)', async (status) => {
      await next().set('/ready/a', { ...page(), status }, life)
      expect(await next().get('/ready/a', life)).not.toBeNull()
      expect(files()).toHaveLength(1)
    })

    it('takes the place of the page an address had, as after a rename', async () => {
      await next().set('/ready/old-name', page(), life)
      await next().set('/ready/old-name', page(308), life)
      expect(await next().get('/ready/old-name', life)).toMatchObject({ value: { status: 308 } })
    })

    it('lets go of whoever waits for the build', async () => {
      for (const name of ['1', '2', '3']) await next().get(`/ready/${name}`, life)
      const went = vi.fn()
      const waiting = next().get('/ready/4', life).then(went)
      await new Promise((r) => setTimeout(r, 15))
      expect(went).not.toHaveBeenCalled()
      await next().set('/ready/1', page(308), life)
      await new Promise((r) => setTimeout(r, 15))
      expect(went).toHaveBeenCalled()
      await waiting
    })
  })

  it('keeps the «no such document» read behind a missing address off the disk', async () => {
    const read = { data: { body: 'null', headers: {}, url: '' }, kind: 'FETCH', revalidate: 3600 }
    const how = { fetchCache: true, kind: 'FETCH', tags: ['pages_none'] }
    await open(1_000_000).set('read-none', read, how)
    // Read again when stale: still no file, though there is now something in memory for the key.
    await open(1_000_000).set('read-none', read, how)
    await open(1_000_000).set('read-undefined', { ...read, data: { headers: {}, url: '' } }, how)
    expect(await open(1_000_000).get('read-none', how)).toMatchObject({ value: read })
    expect(readdirSync(root, { recursive: true }).filter((name) => String(name).includes('read-'))).toEqual([])
  })

  it('does not show a page past the moment it named, and shows another one for its whole life', async () => {
    const life = { expire: 604_800, revalidate: 300 }
    const tagged = (...tags: string[]) => ({ ...page(), headers: { 'x-next-cache-tags': ['posts_list', ...tags, 'pages_a'].join(',') } })
    const at = (seconds: number) => `${UNTIL_TAG}${Math.floor(Date.now() / 1000) + seconds}`
    const stored = async (key: string, data: object) => {
      await open(0).set(key, data, { ...as, cacheControl: life })
      return ((await open(0).get(key, as)) as { cacheControl: { expire: number; revalidate: number } }).cacheControl
    }
    expect(await stored('/ready/plain', tagged())).toMatchObject(life)
    const tonight = await stored('/ready/tonight', tagged(at(90_000), at(7200)))
    expect([tonight.revalidate, Math.abs(tonight.expire - 7200) < 3]).toEqual([300, true])
    const soon = await stored('/ready/soon', tagged(at(60)))
    expect([soon.expire <= 61, soon.revalidate <= 61]).toEqual([true, true])
    // When a render fails, Next puts the old page back: past its moment it is not taken, or an ended offer would show again.
    await open(0).set('/ready/ended', tagged(at(-60)), { ...as, cacheControl: life })
    expect(await open(0).get('/ready/ended', as)).toBeNull()
  })

  // Mutations, each RED: `late` ignored by the store; `late` added to `revalidate` too; the latest end taken instead of the nearest.
  it('shows a page for as long past its moment as it allows, and has it drawn anew meanwhile', async () => {
    const life = { expire: 604_800, revalidate: 86_400 }
    await pageUntil(new Date(Date.now() + 60_000), 3600)
    const own = tagged_.at(-1)
    const tagged = (...tags: unknown[]) => ({ ...page(), headers: { 'x-next-cache-tags': ['posts_list', ...tags].join(',') } })
    const stored = async (key: string, data: object) => {
      await open(0).set(key, data, { ...as, cacheControl: life })
      return ((await open(0).get(key, as)) as { cacheControl: { expire: number; revalidate: number } }).cacheControl
    }
    const { expire, revalidate } = await stored('/ready/late', tagged(own))
    expect([revalidate <= 60, expire > 3600, expire <= 3660]).toEqual([true, true, true])
    // When a render fails after the moment, Next puts the old page back with a new date: not taken, it goes on ageing.
    await open(0).set('/ready/failed', tagged(`${UNTIL_TAG}${Math.floor(Date.now() / 1000) - 60}_3600`), { ...as, cacheControl: life })
    expect(await open(0).get('/ready/failed', as)).toBeNull()
    // Another moment of the page that allows nothing still ends it.
    const at = Math.floor(Date.now() / 1000)
    expect((await stored('/ready/both', tagged(own, `${UNTIL_TAG}${at + 120}`))).expire).toBeLessThanOrEqual(121)
  })

  it('reads the moment pageUntil writes', async () => {
    await pageUntil(new Date(Date.now() - 60_000))
    await open(0).set('/ready/over', { ...page(), headers: { 'x-next-cache-tags': tagged_.join(',') } }, as)
    expect(await open(0).get('/ready/over', as)).toBeNull()
    // «As late as you like» has to stay a number for the handler, or the page never ends.
    await pageUntil(new Date(Date.now() + 60_000), Number.POSITIVE_INFINITY)
    await open(0).set('/ready/ever', { ...page(), headers: { 'x-next-cache-tags': String(tagged_.at(-1)) } }, as)
    expect(
      ((await open(0).get('/ready/ever', as)) as { cacheControl: { revalidate: number } }).cacheControl.revalidate,
    ).toBeLessThanOrEqual(60)
  })

  // Mutation: keep `flushToDisk` when there is no directory -> RED.
  it('keeps pages in memory only when its directory cannot be written to', async () => {
    const own = join(root, 'next')
    vi.stubEnv('PAGE_CACHE_DIR', join(root, 'not-mounted'))
    delete load.cache[load.resolve(handler)]
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = open(1_000_000, own)
    await store.set('/ready/a', page(), as)
    expect(await store.get('/ready/a', as)).not.toBeNull()
    expect(readdirSync(root)).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('page cache: start failed'))
    log.mockRestore()
  })

  // Mutation: let `write` throw -> RED.
  it('does not fail a render when the volume refuses a write', async () => {
    writeFileSync(join(root, 'file'), '')
    ;(globalThis as { __pageCacheDir?: string }).__pageCacheDir = join(root, 'file')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(open(0).set('/ready/a', page(), as)).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('page cache: write failed'))
    log.mockRestore()
  })

  // Mutation: drop `!root` in `get` -> the fourth page waits for a place, RED.
  it('is Next’s own store when PAGE_CACHE_DIR is unset: nothing waits', async () => {
    vi.stubEnv('PAGE_CACHE_DIR', '')
    delete load.cache[load.resolve(handler)]
    const store = open(1_000_000, join(root, 'next'))
    const asked = Promise.all(['1', '2', '3', '4'].map((name) => store.get(`/ready/${name}`, as)))
    expect(await Promise.race([asked, new Promise((r) => setTimeout(r, 1000, 'still waiting'))])).toEqual([null, null, null, null])
    await store.set('/ready/1', page(), as)
    expect(await store.get('/ready/1', as)).not.toBeNull()
  })

  /** Another process over the same volume. */
  const restart = async () => {
    delete (globalThis as { __pageCacheDir?: unknown }).__pageCacheDir
    await new Promise((r) => setTimeout(r, 3))
    return open(0)
  }

  // Mutations, each RED: remove whatever is there at start; date nothing; remove nothing.
  it('starts empty in a directory of its own, and leaves the store of a living process alone', async () => {
    const serving = open(0)
    await serving.set('/ready/a', page(), as)
    const [first] = readdirSync(root)
    // A new version that fails to start is started again and again.
    for (let n = 0; n < 3; n++) expect(await (await restart()).get('/ready/a', as)).toBeNull()
    expect(await serving.get('/ready/a', as)).not.toBeNull()

    const old = new Date(Date.now() - 6 * 60_000)
    for (const name of readdirSync(root)) utimesSync(join(root, name), old, old)
    mkdirSync(join(root, 'gone'))
    utimesSync(join(root, 'gone'), old, old)
    // The four above are alive in this process and date their directories again at their next beat.
    await vi.waitFor(() => expect(readdirSync(root)).not.toContain('gone'), { timeout: 3000 })
    expect(readdirSync(root)).toContain(first)
  })

  describe('beside another version', () => {
    const { tagsManifest } = load('next/dist/server/lib/incremental-cache/tags-manifest.external')
    const list = () => join(root, 'beside/server/retired')
    /** What Next passes for `revalidateTag(tag, 'max')`. */
    const max = { expire: 31_536_000 }
    const tagged = (tag: string) => ({ ...page(), headers: { 'x-next-cache-tags': tag } })
    const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
    const told = () => {
      const [own] = readdirSync(root).filter((name) => name !== 'beside')
      return readFileSync(join(root, own, 'server/retired'), 'utf8')
    }
    beforeEach(() => mkdirSync(join(root, 'beside/server'), { recursive: true }))

    // An edit reaches one process. Mutations, each RED: `tell` writes nothing; `listen` skips the neighbour; `listen` reads only what was there first.
    it('takes over what the other has retired', async () => {
      const store = open(0)
      for (const tag of ['pages_b', 'pages_c']) {
        await store.set('/ready/a', tagged(tag), as)
        await tick()
        await store.revalidateTag([tag], { expire: 0 })
        const said = told()
        tagsManifest.delete(tag)
        writeFileSync(list(), said)
        expect(await open(0).get('/ready/a', as)).not.toBeNull()
        await vi.waitFor(async () => expect(await open(0).get('/ready/a', as)).toBeNull(), { timeout: 3000 })
      }
    })

    // The version being replaced may stop before its lists' time comes. Mutation: `tell` when the tag is retired, not when it is saved -> RED.
    it('tells of every save at once, also when it waits with the list itself', async () => {
      const store = open(0)
      await store.revalidateTag(['posts_d'], max)
      await store.revalidateTag(['posts_d'], max)
      expect(told().match(/posts_d/g)).toHaveLength(2)
    })

    // Mutations, each RED: the last line of a tag wins; take over a mark the other made before this page was drawn.
    it('does not bring back a page that was retired at once', async () => {
      const store = open(0)
      await store.set('/ready/a', tagged('pages_e'), as)
      await tick()
      await store.revalidateTag(['pages_e'], { expire: 0 })
      writeFileSync(list(), `\n${JSON.stringify(['pages_e', { expire: 0 }])}\n\n${JSON.stringify(['pages_e', max])}\n`)
      await tick(1300)
      expect(await open(0).get('/ready/a', as)).toBeNull()
    })

    // A full volume cuts a line short. Mutations, each RED: one `attempt` for the whole list; count the bytes of a line that has no end yet.
    it('hears on past a broken line, and a line that was still being written', async () => {
      const store = open(0)
      await store.set('/ready/a', tagged('pages_f'), as)
      await store.set('/ready/b', tagged('pages_g'), as)
      await tick()
      const [f, g] = ['pages_f', 'pages_g'].map((tag) => JSON.stringify([tag, { expire: 0 }]))
      writeFileSync(list(), `\n["pages_x\n${f}\n\n${g.slice(0, 9)}`)
      await vi.waitFor(async () => expect(await open(0).get('/ready/a', as)).toBeNull(), { timeout: 3000 })
      expect(await open(0).get('/ready/b', as)).not.toBeNull()
      writeFileSync(list(), `\n["pages_x\n${f}\n\n${g}\n`)
      await vi.waitFor(async () => expect(await open(0).get('/ready/b', as)).toBeNull(), { timeout: 3000 })
    })

    // The other took a paused process for gone. Mutation: date the directory without making it again -> RED.
    it('starts its store anew when the other has removed it', async () => {
      const store = open(0)
      await store.set('/ready/a', page(), as)
      const [own] = readdirSync(root).filter((name) => name !== 'beside')
      rmSync(join(root, own), { recursive: true })
      await vi.waitFor(() => expect(readdirSync(join(root, own))).toEqual(['server']), { timeout: 3000 })
      await store.revalidateTag(['pages_h'], { expire: 0 })
      expect(told()).toContain('pages_h')
    })
  })
})
