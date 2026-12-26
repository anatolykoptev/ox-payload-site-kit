import { existsSync } from 'node:fs'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

import { withStoredPages } from '../../src/pages/config.js'

// A test or a tool that runs the config through Vite. Mutation: write the path as `new URL('./handler.cjs', import.meta.url)` -> RED.
it('keeps its path when Vite transforms it for a browser-like environment', async () => {
  const server = await createServer({ configFile: false, logLevel: 'silent', server: { middlewareMode: true, ws: false } })
  try {
    const out = await server.environments.client.transformRequest('/src/pages/config.ts')
    expect(out?.code).toContain('handler.cjs')
    expect(out?.code).not.toContain('/src/pages/handler.cjs')
  } finally {
    await server.close()
  }
})

it('sets the handler and the expiry, and keeps what the site set', () => {
  const set = withStoredPages({ output: 'standalone' })
  expect(set).toMatchObject({ output: 'standalone', expireTime: 604_800 })
  expect(existsSync(set.cacheHandler as string)).toBe(true)
  expect(withStoredPages({ cacheHandler: '/own.js', expireTime: 60 })).toEqual({ cacheHandler: '/own.js', expireTime: 60 })
})
