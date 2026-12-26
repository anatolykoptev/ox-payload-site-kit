import { expect, it, vi } from 'vitest'

import { boundedRead } from '../../src/pages/boundedRead.js'

/** Next's store as far as this needs it: what a read returns is kept, what it throws is not. */
const stored = vi.hoisted(() => [] as unknown[])
vi.mock('next/cache.js', () => ({
  unstable_cache: (read: () => Promise<unknown>) => async () => {
    const value = await read()
    stored.push(value)
    return value
  },
}))
const options = { revalidate: 60, tags: ['posts_list'] }

// Mutation: drop the size check -> the first case RED (Next is handed the entry); let the error through -> RED too.
it('answers with an entry Next would reject, and does not store it', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const big = 'x'.repeat(1_600_000)
  expect(await boundedRead(async () => big, ['big'], options)()).toBe(big)
  expect(stored).toEqual([])
  expect(log).toHaveBeenCalledOnce()
  expect(await boundedRead(async () => 'small', ['small'], options)()).toBe('small')
  expect(stored).toEqual(['small'])
})

it('takes a read that found nothing', async () => {
  expect(await boundedRead(async () => undefined, ['none'], options)()).toBeFalsy()
})

it('leaves any other failure a failure', async () => {
  const failing = boundedRead(
    async () => {
      throw new Error('down')
    },
    ['failing'],
    options,
  )
  await expect(failing()).rejects.toThrow('down')
})
