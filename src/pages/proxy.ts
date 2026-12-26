// Safe in the proxy runtime: imports nothing but `next/server`.
import { type NextRequest, NextResponse } from 'next/server.js'

/**
 * What a search engine, a social network or Next's router adds to a link by itself: no page reads it. The marks of a campaign (`utm_*`,
 * `yclid`) are not here: a moved page hands them on to its new address, which a stored redirect cannot.
 */
const TRACKING = /^(ysclid|fbclid|_openstat|etext|rbsnp|_rsc)$/i

/** The cookie Next's draft mode sets: an editor's preview is never the public page. */
const DRAFT_COOKIE = '__prerender_bypass'

const hostName = (header: null | string): string => (header ?? '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')

export type StoredPages = {
  /** The site's public host. One render serves everybody, so it serves one host: another has other robots, counters or pages. */
  host: string
  /**
   * The path of the stored twin of a page, or null for a page rendered per request. `search` holds the query without the tracking marks:
   * answer null for every query you do not serve from a twin, or a filtered address gets the unfiltered page.
   */
  pathFor: (pathname: string, search: URLSearchParams) => null | string
}

/**
 * The rewrite to the stored twin of a page, when the request is for the page as everybody sees it; null otherwise. A page `pathFor` does not
 * know is slow, never wrong. The query stays on the rewritten address; a `force-static` twin does not see it.
 */
export function storedPage(request: NextRequest, { host, pathFor }: StoredPages): NextResponse | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  if (request.cookies.has(DRAFT_COOKIE) || hostName(request.headers.get('host')) !== hostName(host)) return null
  const { pathname, searchParams } = request.nextUrl
  // Another spelling of an address is not the address.
  if (pathname.includes('//')) return null
  const twin = pathFor(pathname, new URLSearchParams([...searchParams].filter(([name]) => !TRACKING.test(name))))
  if (!twin) return null
  // `nextUrl`, not `url`: a target whose host is not the request's own is fetched over the network, through the proxy again.
  const url = request.nextUrl.clone()
  url.pathname = twin
  return NextResponse.rewrite(url)
}
