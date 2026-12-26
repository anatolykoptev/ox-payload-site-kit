import { unstable_cache as nextCache } from 'next/cache.js'
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external.js'
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external.js'
import { expect, it, vi } from 'vitest'

import { cachedRead } from '../../src/pages/cachedRead.js'

// Next takes it from the global its own server sets, once, when it is loaded: without the `await` a slow machine loads it first.
await vi.hoisted(async () => Object.assign(globalThis, { AsyncLocalStorage: (await import('node:async_hooks')).AsyncLocalStorage }))

/** One stored page asks for the same read twice; a publish retires it in between, so the second time the entry is there and stale. */
async function twiceInOnePage(cache: typeof cachedRead) {
  let asked = 0
  const incrementalCache = {
    generateSimpleCacheKey: async () => 'key',
    get: async () => (asked++ === 0 ? null : { isStale: true, value: { kind: 'FETCH', data: { body: '["old"]' } } }),
    set: async () => {},
  }
  const page = { incrementalCache, isStaticGeneration: true, nextFetchId: 1, route: '/posts/[slug]' }
  const read = cache(async () => ['fresh'], ['posts'], { tags: ['posts_list'] })
  return workAsyncStorage.run(page as never, () =>
    workUnitAsyncStorage.run({ type: 'prerender-legacy', revalidate: 60, tags: null } as never, async () => [await read(), await read()]),
  )
}

// Next's own code, not a stand-in. When the first case fails after an upgrade, Next has fixed it and `cachedRead.ts` can go.
it('Next answers the second read with undefined', async () => {
  expect(await twiceInOnePage(nextCache as never)).toEqual([['fresh'], undefined])
})

/** Next's store of one entry per key, read outside a page, where `unstable_cache` answers from the store alone. */
function store() {
  const entries = new Map<string, unknown>()
  Object.assign(globalThis, {
    __incrementalCache: {
      generateSimpleCacheKey: async (key: string) => key,
      get: async (key: string) => (entries.has(key) ? { isStale: false, value: entries.get(key) } : null),
      set: async (key: string, value: unknown) => void entries.set(key, value),
    },
  })
  return entries
}

// Mutation: hand Next the read itself -> it is read on every visit and the entry has no body, RED.
it('keeps «not found» as null, and reads it once', async () => {
  const entries = store()
  let reads = 0
  const first = cachedRead(async (): Promise<string | undefined> => {
    reads++
    return undefined
  }, ['unknown'])
  expect([await first(), await first()]).toEqual([null, null])
  expect(reads).toBe(1)
  expect([...entries.values()]).toEqual([expect.objectContaining({ data: expect.objectContaining({ body: 'null' }) })])
})

// Mutation: drop `found.toString` -> both reads get the same key, RED.
it('leaves each read its own key', async () => {
  store()
  expect([await cachedRead(async () => 'one')(), await cachedRead(async () => 'two')()]).toEqual(['one', 'two'])
})

it('a page gets both answers through cachedRead', async () => {
  expect(await twiceInOnePage(cachedRead)).toEqual([['fresh'], ['fresh']])
})
