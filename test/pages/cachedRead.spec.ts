import { describe, expect, it, vi } from 'vitest'

import { cachedRead } from '../../src/pages/cachedRead.js'

const stored = vi.hoisted(() => ({ answers: [] as unknown[] }))
vi.mock('next/cache.js', () => ({ unstable_cache: () => async () => stored.answers.shift() }))

describe('a cached read that Next answers with undefined', () => {
  it('is read again', async () => {
    stored.answers = [undefined]
    expect(await cachedRead(async (n: number) => n * 2, ['twice'])(21)).toBe(42)
  })

  it('leaves every other answer alone', async () => {
    const read = vi.fn(async () => 'fresh')
    for (const answer of [null, 0, '', [], 'stored']) {
      stored.answers = [answer]
      expect(await cachedRead(read, ['kept'])()).toBe(answer)
    }
    expect(read).not.toHaveBeenCalled()
  })
})
