import { beforeEach, expect, it, vi } from 'vitest'

import { keptRead } from '../../src/pages/keptRead.js'

/** Next's store as far as a list needs it: an answer is kept as text under its key until its tag is retired. */
const next = vi.hoisted(() => ({ stored: new Map<string, string>() }))
vi.mock('next/cache.js', () => ({
  unstable_cache:
    (read: (...args: unknown[]) => Promise<unknown>, keys: string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args])
      if (!next.stored.has(key)) next.stored.set(key, JSON.stringify(await read(...args)))
      return JSON.parse(next.stored.get(key) as string)
    },
}))
const retire = () => next.stored.clear()

const shelf = globalThis as { __keptReads?: Map<string, unknown> }
beforeEach(() => {
  retire()
  shelf.__keptReads?.clear()
})
const options = { revalidate: 60, tags: ['posts_list'] }

/**
 * Mutations: return Next's own answer instead of the kept list -> the first case RED; drop the `began` check -> the third;
 * return `kept.value` without the fill -> the fourth; drop `frozen` -> the fifth.
 */
it('gives every page the same list, read once, and Next stores no copy of it', async () => {
  const read = vi.fn(async () => [{ title: 'Garden' }])
  const list = keptRead(read, ['one'], options)
  const answers = [await list(), await list(), await list()]
  expect(read).toHaveBeenCalledTimes(1)
  expect(new Set(answers).size).toBe(1)
  expect([...next.stored.values()]).toEqual(['true'])
})

it('reads again once the tag is retired, and keeps each flag apart', async () => {
  let title = 'old'
  const list = keptRead(async (search: boolean) => [title, search], ['two'], options)
  expect([await list(false), await list(true)]).toEqual([
    ['old', false],
    ['old', true],
  ])
  title = 'new'
  expect(await list(true)).toEqual(['old', true])
  retire()
  expect([await list(false), await list(true)]).toEqual([
    ['new', false],
    ['new', true],
  ])
})

it('a slow read that began earlier does not put the older rows back', async () => {
  let open = () => {}
  const slow = keptRead(
    async () => {
      await new Promise<void>((go) => {
        open = go
      })
      return ['old']
    },
    ['three'],
    options,
  )
  // The same list asked for through another bundle: its own function, the one shelf.
  const quick = keptRead(async () => ['new'], ['three'], options)
  const late = slow()
  await new Promise((r) => setTimeout(r, 5))
  expect(await quick()).toEqual(['new'])
  open()
  await late
  expect(await quick()).toEqual(['new'])
})

it('reads the list when Next remembers it and this process does not', async () => {
  const list = keptRead(async () => ['row'], ['four'], options)
  await list()
  shelf.__keptReads?.clear()
  expect(await list()).toEqual(['row'])
})

it('a page that tries to change the shared list fails there and then', async () => {
  const [row] = await keptRead(async () => [{ photos: [1] }], ['five'], options)()
  expect(() => row.photos.push(2)).toThrow(TypeError)
})

// Mutation: read with `read` itself instead of the shared read -> RED.
it('reads twice for ten pages asking at once, not ten times', async () => {
  const read = vi.fn(async () => ['row'])
  const list = keptRead(read, ['six'], options)
  await Promise.all(Array.from({ length: 10 }, () => list()))
  expect(read.mock.calls.length).toBeLessThanOrEqual(2)
})

// Mutation: a shelf per call of keptRead instead of one for the process -> RED.
it('serves one list to every bundle that loads it', async () => {
  await keptRead(async () => ['first'], ['seven'], options)()
  const other = vi.fn(async () => ['second'])
  expect(await keptRead(other, ['seven'], options)()).toEqual(['first'])
  expect(other).not.toHaveBeenCalled()
})
