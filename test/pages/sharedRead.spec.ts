import { describe, expect, it } from 'vitest'

import { sharedRead } from '../../src/pages/sharedRead.js'

/**
 * The race this guards: a page asks for the catalogue after a publish while an older read is still running. Joining that read would store the
 * rows from before the publish. Mutations: return `flight.running` for a caller that finds one -> the first case RED; drop the map -> the
 * second RED; never delete the entry -> the third RED.
 */
const reader = () => {
  let value = 'old',
    reads = 0
  const gates: (() => void)[] = []
  const read = sharedRead(async (id: number) => {
    reads++
    const seen = `${value}${id}`
    await new Promise<void>((open) => gates.push(open))
    if (seen === 'bad1') throw new Error('down')
    return seen
  })
  const release = async () => {
    while (gates.length) {
      gates.shift()?.()
      await new Promise((r) => setTimeout(r))
    }
  }
  return {
    read,
    release,
    reads: () => reads,
    set: (next: string) => {
      value = next
    },
  }
}

describe('a shared read', () => {
  it('gives a caller that came during a read the rows of a read started after it asked', async () => {
    const r = reader()
    const first = r.read(1)
    r.set('new')
    const second = r.read(1)
    await r.release()
    expect([await first, await second]).toEqual(['old1', 'new1'])
  })

  it('reads twice for a hundred callers, and separately for other arguments', async () => {
    const r = reader()
    const all = Promise.all([...Array.from({ length: 100 }, () => r.read(1)), r.read(2)])
    await r.release()
    expect(await all).toHaveLength(101)
    expect(r.reads()).toBe(3)
  })

  it('starts afresh once the read is over, and after one that failed', async () => {
    const r = reader()
    r.set('bad')
    const failed = expect(r.read(1)).rejects.toThrow('down')
    r.set('new')
    const next = r.read(1)
    await r.release()
    await failed
    expect(await next).toBe('new1')
    const last = r.read(1)
    await r.release()
    expect(await last).toBe('new1')
    expect(r.reads()).toBe(3)
  })
})
