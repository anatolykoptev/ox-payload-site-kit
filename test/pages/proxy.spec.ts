import { NextRequest } from 'next/server.js'
import { describe, expect, it } from 'vitest'

import { storedPage } from '../../src/pages/proxy.js'

const pathFor = (pathname: string, search: URLSearchParams) => (search.size ? null : `/ready/page${pathname}`)
const twin = (path: string, init?: ConstructorParameters<typeof NextRequest>[1], host = 'example.com') => {
  const request = new NextRequest(`https://${host}${path}`, { ...init, headers: { host, ...(init?.headers as Record<string, string>) } })
  const target = storedPage(request, { host: 'example.com', pathFor })?.headers.get('x-middleware-rewrite')
  return target ? new URL(target).pathname : null
}

describe('which request gets the stored page', () => {
  it('the plain address, and one with tracking marks alone', () => {
    expect(twin('/posts/a')).toBe('/ready/page/posts/a')
    for (const query of ['?fbclid=x', '?ysclid=x&_rsc=1', '?_openstat=1&etext=2&rbsnp=3', '?FBCLID=x'])
      expect(twin(`/posts/a${query}`), query).toBe('/ready/page/posts/a')
    expect(twin('/posts/a', { method: 'HEAD' })).toBe('/ready/page/posts/a')
    expect(twin('/posts/a', {}, 'EXAMPLE.com:443')).toBe('/ready/page/posts/a')
  })

  it('not a draft preview, a write, a query the site does not know, a campaign, another host or another spelling', () => {
    expect(twin('/posts/a', { headers: { cookie: '__prerender_bypass=x' } })).toBeNull()
    expect(twin('/posts/a', { method: 'POST' })).toBeNull()
    for (const path of ['/posts/a?page=2', '/posts/a?utm_source=x', '/posts/a?yclid=1', '/posts/a?fbclid=1&q=a', '/posts//a'])
      expect(twin(path), path).toBeNull()
    expect(twin('/posts/a', {}, 'other.example.com')).toBeNull()
  })

  it('a query the site serves from a twin reaches pathFor without the marks', () => {
    const request = new NextRequest('https://example.com/?view=all&fbclid=1', { headers: { host: 'example.com' } })
    let asked = ''
    storedPage(request, {
      host: 'example.com',
      pathFor: (_, search) => {
        asked = String(search)
        return null
      },
    })
    expect(asked).toBe('view=all')
  })
})
