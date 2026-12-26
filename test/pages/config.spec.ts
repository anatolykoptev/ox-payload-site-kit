import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'

import { withStoredPages } from '../../src/pages/config.js'

it('sets the handler and the expiry, and keeps what the site set', () => {
  const set = withStoredPages({ output: 'standalone' })
  expect(set).toMatchObject({ output: 'standalone', expireTime: 604_800 })
  expect(existsSync(set.cacheHandler as string)).toBe(true)
  expect(withStoredPages({ cacheHandler: '/own.js', expireTime: 60 })).toEqual({ cacheHandler: '/own.js', expireTime: 60 })
})
