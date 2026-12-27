import { beforeEach, describe, expect, it, vi } from 'vitest'

import { forgetRows, keptRows, readWhole } from '../../src/pages/longList.js'

/**
 * Mutations, each RED. `readWhole`: `limit: 0` -> «never asks for more»; no sort -> «newest first»; pages by number instead of by id -> «hides no
 * other». `keptRows`: no `at !==` filter -> «reads only»; no `=== at` for a kept row -> «withdrawn between»; the order of the kept rows instead of
 * the query's -> «the order»; the day dropped -> «after a day»; `keep` dropped -> «keeps back»; the shelf emptied instead of replaced -> «told to forget»; no check of `updated_at` -> «refuses a query».
 */
type Post = { _status: string; createdAt: string; id: number; note?: string; title: string; updatedAt: string }
type Query = {
  limit: number
  where: { and?: { id?: { greater_than?: number; in?: number[] } }[] }
}
let store: Post[] = []
let asked: number[][] = []
/** Runs once, after a list has asked which rows there are and before it reads them. */
let between: (() => void) | undefined
const published = () => store.filter(({ _status }) => _status === 'published')
const payload = {
  db: {
    drizzle: {
      execute: async () => ({
        rows: published()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id - b.id)
          .map(({ id, updatedAt }) => ({ id: String(id), updated_at: updatedAt })),
      }),
    },
  },
  find: async ({ limit, where }: Query) => {
    between?.()
    between = undefined
    const only = where.and?.flatMap(({ id }) => id?.in ?? []) ?? []
    const after = Math.max(0, ...(where.and?.flatMap(({ id }) => id?.greater_than ?? []) ?? []))
    asked.push(only.length ? only : [limit])
    const docs = published().filter(({ id }) => id > after && (!only.length || only.includes(id)))
    return { docs: docs.sort((a, b) => a.id - b.id).slice(0, limit || undefined) }
  },
} as never
const post = (id: number, more: Partial<Post> = {}): Post => ({
  _status: 'published',
  createdAt: `2026-01-0${id}`,
  id,
  title: `P${id}`,
  updatedAt: 'a',
  ...more,
})
const many = (n: number) => Array.from({ length: n }, (_, i) => post(i + 1, { createdAt: `2026-01-0${(i % 7) + 1}` }))
const ids = (rows: { id: number }[]) => rows.map(({ id }) => id)
const read = (keep?: (row: Post) => Post) =>
  keptRows<Post>(payload, 'test', { collection: 'posts' as never, keep, marks: 'SELECT id, updated_at' })

beforeEach(() => {
  vi.useRealTimers()
  forgetRows()
  asked = []
  store = [post(1), post(2), post(3)]
})

describe('every row of a large collection', () => {
  const whole = (select?: Record<string, unknown>) =>
    readWhole<Post>(payload, { collection: 'posts' as never, select, where: { _status: { equals: 'published' } } })

  it('never asks for more than a batch, and finds every row once', async () => {
    store = many(250)
    expect(ids(await whole()).sort((a, b) => a - b)).toEqual(ids(many(250)))
    expect(asked).toEqual([[100], [100], [100]])
  })

  it('keeps the newest first, and leaves no field nobody asked for', async () => {
    store = many(250)
    expect((await whole())[0].createdAt).toBe('2026-01-07')
    expect((await whole()).at(-1)?.createdAt).toBe('2026-01-01')
    expect((await whole({ title: true }))[0]).not.toHaveProperty('createdAt')
  })

  it('a row withdrawn on the way hides no other', async () => {
    store = many(250)
    const { find } = payload as { find: (query: Query) => Promise<{ docs: Post[] }> }
    const withdrawing = {
      find: async (query: Query) => {
        const answer = await find(query)
        store = store.filter(({ id }) => id !== 5)
        return answer
      },
    }
    expect(await readWhole(withdrawing as never, { collection: 'posts' as never, where: {} })).toHaveLength(250)
  })
})

describe('the kept rows of a long list', () => {
  it('reads only the rows saved since the last time', async () => {
    await read()
    store[1] = post(2, { title: 'New', updatedAt: 'b' })
    expect((await read()).map(({ title }) => title)).toEqual(['P3', 'New', 'P1'])
    expect(asked).toEqual([[3, 2, 1], [2]])
    await read()
    expect(asked).toHaveLength(2)
  })

  it('drops a withdrawn row, takes a new one, and gives the order of the query', async () => {
    await read()
    store = [post(1, { createdAt: '2026-02-01', updatedAt: 'b' }), post(2, { _status: 'draft' }), post(3), post(4)]
    expect(ids(await read())).toEqual([1, 4, 3])
    expect(asked.at(-1)).toEqual([1, 4])
  })

  it('leaves out a row withdrawn between the two queries, whatever it was before', async () => {
    await read()
    store[1] = post(2, { updatedAt: 'b' })
    between = () => {
      store[1] = post(2, { _status: 'draft' })
    }
    expect(ids(await read())).toEqual([3, 1])
  })

  it('takes a row saved between the two queries once more the next time', async () => {
    between = () => {
      store[1] = post(2, { title: 'Second', updatedAt: 'b' })
    }
    await read()
    await read()
    expect(asked).toEqual([[3, 2, 1], [2]])
  })

  it('keeps back what the caller drops, on every read', async () => {
    store = [post(1, { note: 'secret' })]
    const keep = ({ note: _, ...row }: Post) => row as Post
    for (const _ of [1, 2]) expect((await read(keep))[0]).not.toHaveProperty('note')
  })

  it('reads everything anew after a day, and at once when told to forget', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
    await read()
    vi.setSystemTime(new Date('2026-12-27T11:59:00Z'))
    await read()
    expect(asked).toHaveLength(1)
    vi.setSystemTime(new Date('2026-12-27T12:01:00Z'))
    await read()
    expect(asked).toHaveLength(2)
    forgetRows()
    await read()
    expect(asked).toHaveLength(3)
  })

  it('told to forget while a read is running, does not take that read’s old rows for good', async () => {
    await read()
    store[0] = post(1, { updatedAt: 'b' })
    // Direct SQL: another title under the same date.
    between = () => {
      store[1] = post(2, { title: 'Past the CMS' })
      forgetRows()
    }
    await read()
    expect((await read()).map(({ title }) => title)).toEqual(['P3', 'Past the CMS', 'P1'])
  })

  it('refuses a query that does not say when a row was saved: an edit would never be seen', async () => {
    store = [post(1, { updatedAt: undefined })]
    await expect(read()).rejects.toThrow('no updated_at')
  })

  it('asks for a hundred rows at a time', async () => {
    store = many(250)
    expect(await read()).toHaveLength(250)
    expect(asked.map((one) => one.length)).toEqual([100, 100, 50])
  })
})
