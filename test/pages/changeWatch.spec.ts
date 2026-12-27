import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { changeWatch, type Digests } from '../../src/pages/changeWatch.js'

/**
 * Mutations (each reverted), RED: `changedKeys` over the new keys only -> «a gone row»; `seen = next` before the hand-over -> «when the
 * hand-over fails»; `late = !seen` out of `start` -> «without a baseline»; `if (running)` out of the timer -> «a read that hangs».
 */
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const source = (first: Record<string, string>) => {
  let rows: null | Record<string, string> = first
  const handed: string[][] = []
  const health: boolean[] = []
  let refuse = false
  const watch = changeWatch({
    handOver: async (keys) => {
      if (refuse) throw new Error('refused')
      handed.push([...keys].sort())
    },
    health: (healthy) => health.push(healthy),
    name: 'test',
    read: async (): Promise<Digests> => {
      if (!rows) throw new Error('down')
      return new Map(Object.entries(rows))
    },
  })
  return {
    handed,
    health,
    refuse: (yes: boolean) => {
      refuse = yes
    },
    set: (next: null | Record<string, string>) => {
      rows = next
    },
    watch,
  }
}

describe('changeWatch', () => {
  it('hands on a changed, a new and a gone row, and nothing for an unchanged one', async () => {
    const { handed, set, watch } = source({ a: '1', b: '1', c: '1' })
    await watch.start(100, 60_000)
    await watch.turn()
    expect(handed).toEqual([])
    set({ a: '2', b: '1', d: '1' })
    await watch.turn()
    expect(handed).toEqual([['a', 'c', 'd']])
    await watch.turn()
    expect(handed).toHaveLength(1)
  })

  it('loses nothing when a read fails, and says so', async () => {
    const { handed, health, set, watch } = source({ a: '1' })
    await watch.start(100, 60_000)
    set(null)
    await watch.turn()
    set({ a: '2' })
    await watch.turn()
    expect(handed).toEqual([['a']])
    expect(health).toEqual([true, false, true])
  })

  it('loses nothing when the hand-over fails', async () => {
    const { handed, refuse, set, watch } = source({ a: '1' })
    await watch.start(100, 60_000)
    set({ a: '2' })
    refuse(true)
    await watch.turn()
    refuse(false)
    await watch.turn()
    expect(handed).toEqual([['a']])
  })

  it('without a baseline retires everything once', async () => {
    const { handed, set, watch } = source({})
    set(null)
    await watch.start(100, 60_000)
    set({ a: '1', b: '1' })
    await watch.turn()
    await watch.turn()
    expect(handed).toEqual([['a', 'b']])
  })

  it('does not hold the start for a source that hangs, and counts its late answer as no baseline', async () => {
    vi.useFakeTimers()
    let answer: (rows: Digests) => void = () => undefined
    const handed: string[][] = []
    const watch = changeWatch({
      handOver: async (keys) => void handed.push(keys),
      name: 'test',
      read: () =>
        new Promise<Digests>((resolve) => {
          answer = resolve
        }),
    })
    let started = false
    const start = watch.start(2000, 60_000).then(() => {
      started = true
    })
    await vi.advanceTimersByTimeAsync(2000)
    await start
    expect(started).toBe(true)
    const pending = watch.turn()
    answer(new Map([['a', '1']]))
    await pending
    expect(handed).toEqual([['a']])
  })

  it('a read that hangs later on is not healthy, until it answers', async () => {
    vi.useFakeTimers()
    let answer = (_: Digests) => {}
    const health: boolean[] = []
    let hang = false
    const watch = changeWatch({
      handOver: async () => {},
      health: (healthy) => health.push(healthy),
      name: 'test',
      read: () =>
        hang
          ? new Promise<Digests>((resolve) => {
              answer = resolve
            })
          : Promise.resolve(new Map()),
    })
    await watch.start(100, 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(health).toEqual([true, true])
    hang = true
    await vi.advanceTimersByTimeAsync(2_000)
    expect(health).toEqual([true, true, false])
    answer(new Map())
    await vi.advanceTimersByTimeAsync(0)
    expect(health.at(-1)).toBe(true)
  })
})
