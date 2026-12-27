import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external.js'
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external.js'
import { beforeEach, expect, it, vi } from 'vitest'

import { boundedRead, cachedRead, keptRead, optionalRead, Unstored } from '../../src/pages/index.js'

/**
 * How long a page is stored that was drawn while a read failed. Next's own cache, not a stand-in: it hands out the older answer of a failed read
 * by itself, and only it knows the life of the page. Mutations, each RED: `pageFailed` out of `cachedRead` -> the first two; the mark inside
 * the read instead of after it (Next does not hear a cached read made within another) -> the same two; `Unstored` counted as a failure -> «too
 * big»; its answer not taken when Next has an older one -> the same; `pageFailed` out of `optionalRead` -> «a plain read»; out of `keptRead` -> the last.
 */
// Next takes it from the global its own server sets, once, when it is loaded.
await vi.hoisted(async () => Object.assign(globalThis, { AsyncLocalStorage: (await import('node:async_hooks')).AsyncLocalStorage }))

const DAY = 86_400
const FIVE_MINUTES = 300
const options = { revalidate: DAY, tags: ['posts_list'] }
const down = async (): Promise<string[]> => {
  throw new Error('down')
}

/** Draws a page. `stored` is what Next holds for its data reads, all of it retired by a save; the life of the page comes back with it. */
async function draw<T>(page: () => Promise<T>, stored?: unknown, isStale = true) {
  const incrementalCache = {
    generateSimpleCacheKey: async (key: string) => key,
    get: async (key: string) =>
      stored === undefined || key.includes('page-failed')
        ? null
        : { isStale, value: { data: { body: JSON.stringify(stored) }, kind: 'FETCH' } },
    set: async () => {},
  }
  const life = { revalidate: DAY, tags: null, type: 'prerender-legacy' }
  const work = { incrementalCache, isStaticGeneration: true, nextFetchId: 1, route: '/posts/[slug]' }
  const shown = await workAsyncStorage.run(work as never, () => workUnitAsyncStorage.run(life as never, page))
  return { life: life.revalidate, shown }
}

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})

it('a page that catches the failure of its read is drawn again in five minutes', async () => {
  const list = cachedRead(down, ['list'], options)
  expect(await draw(() => list().catch(() => 'nothing'))).toEqual({ life: FIVE_MINUTES, shown: 'nothing' })
  await expect(draw(list)).rejects.toThrow('down')
})

it('so is one that got the older answer from Next, which says nothing to the page', async () => {
  expect(await draw(cachedRead(down, ['list'], options), ['old'])).toEqual({ life: FIVE_MINUTES, shown: ['old'] })
})

it('a page whose reads went well keeps its whole life', async () => {
  expect(
    await draw(
      cachedRead(async () => ['new'], ['list'], options),
      ['old'],
    ),
  ).toEqual({ life: DAY, shown: ['new'] })
  expect(await draw(() => optionalRead('list', async () => ['new']))).toEqual({ life: DAY, shown: ['new'] })
})

it('an answer too big to store is no failure, and an older one does not take its place', async () => {
  const big = 'x'.repeat(1_600_000)
  const read = boundedRead(async () => big, ['big'], options)
  for (const stored of [undefined, 'old']) {
    const { life, shown } = await draw(read, stored)
    expect([life, shown === big]).toEqual([DAY, true])
  }
})

it('a list kept in memory hands on an answer that is not to be stored, whatever it holds from before', async () => {
  let answer: string[] | Unstored<string[]> = new Unstored('half of it', ['half'])
  const list = keptRead(
    async () => {
      if (answer instanceof Unstored) throw answer
      return answer
    },
    ['half'],
    options,
  )
  expect(await draw(list)).toEqual({ life: DAY, shown: ['half'] })
  // Next remembers the list, and this process does not.
  expect(await draw(list, true, false)).toEqual({ life: DAY, shown: ['half'] })
  answer = ['whole']
  expect((await draw(list)).shown).toEqual(['whole'])
  answer = new Unstored('half of it', ['half'])
  expect(await draw(list, true)).toEqual({ life: DAY, shown: ['half'] })
})

it('a plain read the page can do without: a line in the log, and five minutes', async () => {
  expect(await draw(() => optionalRead('shelf of 7', down, []))).toEqual({ life: FIVE_MINUTES, shown: [] })
  expect(log.mock.calls).toEqual([['shelf of 7: failed, the page is drawn without it:', 'down']])
  expect(await draw(() => optionalRead('shelf of 7', down))).toEqual({ life: FIVE_MINUTES, shown: undefined })
})

it('needs no page: a script gets the fallback', async () => {
  expect(await optionalRead('shelf', down, null)).toBeNull()
})

it('a list Next remembers and this process does not', async () => {
  const list = keptRead(down, ['kept'], options)
  expect(await draw(() => list().catch(() => 'nothing'), true, false)).toEqual({ life: FIVE_MINUTES, shown: 'nothing' })
})
