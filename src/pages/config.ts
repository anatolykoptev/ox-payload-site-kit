import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

/** A stored page older than this (a week) is never shown again, even once, while it is rendered anew. */
const EXPIRE_SECONDS = 604_800

/**
 * Points Next's page store at `./handler.cjs`. What the site has set itself stays. The path is not `new URL('./handler.cjs', import.meta.url)`:
 * Vite reads that as an asset and rewrites it, and the result is no file path.
 */
export const withStoredPages = (config: NextConfig): NextConfig => ({
  ...config,
  cacheHandler: config.cacheHandler ?? join(dirname(fileURLToPath(import.meta.url)), 'handler.cjs'),
  expireTime: config.expireTime ?? EXPIRE_SECONDS,
})
