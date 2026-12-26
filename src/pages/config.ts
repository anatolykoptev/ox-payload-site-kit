import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

/** A stored page older than this (a week) is never shown again, even once, while it is rendered anew. */
const EXPIRE_SECONDS = 604_800

/** Points Next's page store at `./handler.cjs`. What the site has set itself stays. */
export const withStoredPages = (config: NextConfig): NextConfig => ({
  ...config,
  cacheHandler: config.cacheHandler ?? fileURLToPath(new URL('./handler.cjs', import.meta.url)),
  expireTime: config.expireTime ?? EXPIRE_SECONDS,
})
