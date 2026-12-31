import diagnostics_channel from 'node:diagnostics_channel'
import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAgents, reportAiVisits } from '../src/ai-hits/index.js'
import { createReporter, type ReportAiVisitsOptions, type Reporter } from '../src/ai-hits/reporter.js'

const CHANNEL = diagnostics_channel.channel('http.server.response.finish')
const BOT = 'Mozilla/5.0 (compatible; ClaudeBot/1.0; +https://example.com/bot)'
const ENDPOINT = 'https://collector.example.com/v1/hits'
const KEY = 'test-key-value'
const HOUR = 3_600_000

interface Body {
  v: number
  sender: { id: string; started_at: string; dropped: number }
  from: string
  to: string
  hits: { id: string; at: string; status: number; path: string; ua: string; address?: string }[]
}

let reporters: Reporter[] = []
let log: string[] = []
let answers: (number | Error)[] = []
let bodies: Body[] = []
let requests: RequestInit[] = []

const fakeFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
  requests.push(init as RequestInit)
  bodies.push(JSON.parse(String(init?.body)) as Body)
  const answer = answers.shift() ?? 204
  if (answer instanceof Error) throw answer
  return new Response(null, { status: answer })
})

function start(extra: Partial<ReportAiVisitsOptions> = {}): Reporter {
  const reporter = createReporter({ endpoint: ENDPOINT, key: KEY, ...extra }, { fetch: fakeFetch as typeof fetch })
  if (!reporter) throw new Error('not configured')
  reporters.push(reporter)
  return reporter
}

function finish(url: string, headers: Record<string, string> = { 'user-agent': BOT }, status = 200): void {
  CHANNEL.publish({ request: { url, method: 'GET', headers }, response: { statusCode: status } })
}

const tick = () => vi.advanceTimersByTimeAsync(10_000)
const paths = (body: Body | undefined) => body?.hits.map((hit) => hit.path)

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00.000Z') })
  log = []
  answers = []
  bodies = []
  requests = []
  fakeFetch.mockClear()
  vi.spyOn(console, 'warn').mockImplementation((...args) => {
    log.push(args.join(' '))
  })
})

afterEach(() => {
  for (const reporter of reporters) reporter.stop()
  reporters = []
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('capture', () => {
  it('sends a listed agent in the wire format', async () => {
    start()
    finish('/guide', { 'user-agent': BOT, 'x-real-ip': '203.0.113.7' }, 404)
    await tick()
    expect(bodies).toHaveLength(1)
    const body = bodies[0] as Body
    expect(body).toEqual({
      v: 1,
      sender: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), started_at: '2030-01-01T00:00:00.000Z', dropped: 0 },
      from: '2030-01-01T00:00:00.000Z',
      to: '2030-01-01T00:00:10.000Z',
      hits: [
        {
          id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          at: '2030-01-01T00:00:00.000Z',
          status: 404,
          path: '/guide',
          ua: BOT,
          address: '203.0.113.7',
        },
      ],
    })
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.headers).toEqual({ authorization: `Bearer ${KEY}`, 'content-type': 'application/json' })
    expect(requests[0]?.redirect).toBe('error')
  })

  it('never sends a query string or a fragment, and caps the path', async () => {
    start()
    finish('/a?token=secret#frag')
    finish('/b#frag?x=1')
    finish('http://proxy.example.com/c?token=secret')
    finish(`/${'d'.repeat(500)}`)
    await tick()
    expect(paths(bodies[0])).toEqual(['/a', '/b', '/c', `/${'d'.repeat(199)}`])
    expect(JSON.stringify(bodies)).not.toContain('secret')
  })

  it('reads nothing but the user agent of an ordinary visitor', async () => {
    start()
    const read = vi.fn()
    CHANNEL.publish({
      request: {
        get url() {
          read('url')
          return '/private'
        },
        headers: {
          'user-agent': 'Mozilla/5.0 (Macintosh) Safari/605.1.15',
          get 'x-real-ip'() {
            read('address')
            return '203.0.113.7'
          },
        },
      },
      response: { statusCode: 200 },
    })
    finish('/no-agent', {})
    await tick()
    expect(read).not.toHaveBeenCalled()
    expect(bodies[0]?.hits).toEqual([])
  })

  it('skips build assets and keeps robots.txt and the sitemap', async () => {
    start()
    finish('/_next/static/chunks/a.js')
    finish('/base/_next/image?url=x')
    finish('/robots.txt')
    finish('/sitemap.xml')
    await tick()
    expect(paths(bodies[0])).toEqual(['/robots.txt', '/sitemap.xml'])
  })

  it('takes the address from the configured header, last entry of a list, and omits a non-address', async () => {
    start({ addressHeader: 'X-Forwarded-For' })
    finish('/a', { 'user-agent': BOT, 'x-forwarded-for': '198.51.100.1, 2001:db8::1', 'x-real-ip': '203.0.113.7' })
    finish('/b', { 'user-agent': BOT, 'x-forwarded-for': 'not-an-address' })
    await tick()
    expect(bodies[0]?.hits.map((hit) => hit.address)).toEqual(['2001:db8::1', undefined])
  })

  it('caps the declared user agent at 300 characters', async () => {
    start()
    finish('/a', { 'user-agent': `${BOT} ${'x'.repeat(500)}` })
    await tick()
    expect(bodies[0]?.hits[0]?.ua).toHaveLength(300)
  })

  it('takes a site list instead of the bundled one', async () => {
    start({ agents: [{ id: 'mine', userAgentTokens: ['MyBot'] }] })
    finish('/a')
    finish('/b', { 'user-agent': 'mybot/2' })
    await tick()
    expect(paths(bodies[0])).toEqual(['/b'])
  })

  it('knows the assistants and search crawlers', () => {
    expect(defaultAgents.map((agent) => agent.id)).toEqual(
      expect.arrayContaining(['oai-searchbot', 'chatgpt-user', 'perplexitybot', 'claudebot', 'googlebot', 'bingbot']),
    )
  })

  it('cannot throw into the server', async () => {
    start()
    const thrown: unknown[] = []
    const onThrow = (error: unknown) => thrown.push(error)
    process.on('uncaughtException', onThrow)
    try {
      CHANNEL.publish({
        request: {
          url: '/a',
          get headers(): never {
            throw new Error('boom')
          },
        },
        response: {},
      })
      CHANNEL.publish(null)
      await new Promise((resolve) => process.nextTick(resolve))
    } finally {
      process.off('uncaughtException', onThrow)
    }
    expect(thrown).toEqual([])
  })
})

describe('delivery', () => {
  it('sends a heartbeat with no visits at least hourly, and moves "from" only when acknowledged', async () => {
    start()
    await tick()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]?.hits).toEqual([])
    await vi.advanceTimersByTimeAsync(HOUR - 20_000)
    expect(bodies).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(bodies).toHaveLength(2)
    expect(bodies[1]?.from).toBe(bodies[0]?.to)
  })

  it.each([429, 500, 503, 404, new Error('connect refused')])('backs off on %s and retries with the same ids', async (answer) => {
    answers = [answer, answer]
    start()
    finish('/a')
    await tick()
    expect(bodies).toHaveLength(1)
    await tick()
    expect(bodies).toHaveLength(2)
    await tick()
    expect(bodies).toHaveLength(2) // the second failure waits twice as long
    await tick()
    expect(bodies).toHaveLength(3)
    expect(bodies[2]?.hits).toEqual(bodies[0]?.hits)
    expect(bodies[2]?.from).toBe(bodies[0]?.from)
    expect(bodies[2]?.sender.dropped).toBe(0)
    finish('/b')
    await tick()
    expect(paths(bodies[3])).toEqual(['/b'])
    expect(bodies[3]?.from).toBe(bodies[2]?.to)
  })

  it('never logs the key, even when an error quotes it', async () => {
    answers = [new TypeError(`Bearer ${KEY} is an invalid header value`)]
    start()
    await tick()
    expect(log).toEqual(['[ai-hits] report failed (TypeError); retrying'])
  })

  it('gives up on a request after 3 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    start()
    await tick()
    expect(timeout).toHaveBeenCalledWith(3000)
    expect(requests[0]?.signal).toBe(timeout.mock.results[0]?.value)
  })

  it.each([401, 403])('stops until restart on %s, logging one line without the key', async (status) => {
    answers = [status]
    start()
    finish('/a')
    await tick()
    finish('/b')
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(bodies).toHaveLength(1)
    expect(log).toHaveLength(1)
    expect(log[0]).toContain(String(status))
    expect(log[0]).not.toContain(KEY)
  })

  it('drops a batch answered 400, counts it and logs one line without content', async () => {
    answers = [400]
    start()
    finish('/a')
    finish('/b')
    await tick()
    expect(log).toHaveLength(1)
    expect(log[0]).not.toContain('/a')
    expect(log[0]).not.toContain('ClaudeBot')
    finish('/c')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(paths(bodies[1])).toEqual(['/c'])
    expect(bodies[1]?.sender.dropped).toBe(2)
    expect(bodies[1]?.from).toBe(bodies[0]?.from)
  })

  it('halves a batch answered 413 and sends every hit with its own id', async () => {
    answers = [413]
    start()
    for (let i = 0; i < 8; i++) finish(`/p${i}`)
    await tick()
    await tick()
    const sent = bodies.slice(1).flatMap((body) => body.hits)
    expect(bodies[1]?.hits).toHaveLength(4)
    expect(sent.map((hit) => hit.id)).toEqual(bodies[0]?.hits.map((hit) => hit.id))
    expect(bodies.at(-1)?.sender.dropped).toBe(0)
  })

  it('drops a single hit that is still too large', async () => {
    answers = [413]
    start()
    finish('/a')
    await tick()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(bodies[1]?.hits).toEqual([])
    expect(bodies[1]?.sender.dropped).toBe(1)
  })

  it('splits by 500 hits and 256 KiB; only the last body moves "to"', async () => {
    start()
    for (let i = 0; i < 700; i++) finish(`/p${i}`, { 'user-agent': `${BOT} ${'é'.repeat(250)}` })
    await tick()
    expect(bodies.length).toBeGreaterThan(1)
    for (const request of requests) expect(Buffer.byteLength(String(request.body))).toBeLessThanOrEqual(256 * 1024)
    for (const body of bodies) expect(body.hits.length).toBeLessThanOrEqual(500)
    expect(bodies.flatMap((body) => body.hits.map((hit) => hit.path))).toEqual(Array.from({ length: 700 }, (_, i) => `/p${i}`))
    for (const body of bodies.slice(0, -1)) expect(body.to).toBe(body.from)
    expect(bodies.at(-1)?.to).toBe('2030-01-01T00:00:10.000Z')
  })

  it('splits small hits at 500', async () => {
    start({ agents: [{ id: 'b', userAgentTokens: ['b'] }] })
    for (let i = 0; i < 501; i++) finish('/', { 'user-agent': 'b' })
    await tick()
    expect(bodies.map((body) => body.hits.length)).toEqual([500, 1])
  })

  it('keeps about 1000 hits, drops the oldest and counts them', async () => {
    start()
    for (let i = 0; i < 1010; i++) finish(`/p${i}`)
    await tick()
    const sent = bodies.flatMap((body) => body.hits.map((hit) => hit.path))
    expect(sent).toHaveLength(1000)
    expect(sent[0]).toBe('/p10')
    expect(bodies.at(-1)?.sender.dropped).toBe(10)
  })

  it('does not remove unsent hits when the buffer overflows during a request', async () => {
    let answer: (response: Response) => void = () => {}
    fakeFetch.mockImplementationOnce(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Body)
      return new Promise<Response>((resolve) => {
        answer = resolve
      })
    })
    start()
    for (let i = 0; i < 10; i++) finish(`/old${i}`)
    await tick()
    for (let i = 0; i < 1000; i++) finish(`/new${i}`)
    answer(new Response(null, { status: 204 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(bodies).toHaveLength(1) // hits that arrived during the send wait for the next tick
    await tick()
    const later = bodies.slice(1).flatMap((body) => body.hits.map((hit) => hit.path))
    expect(later).toHaveLength(990)
    expect(later.at(-1)).toBe('/new999')
    expect(bodies.at(-1)?.sender.dropped).toBe(10)
  })

  it('flushes what it holds when asked to, even while backing off', async () => {
    answers = [500]
    const reporter = start()
    finish('/a')
    await tick()
    await reporter.flush()
    expect(paths(bodies[1])).toEqual(['/a'])
  })
})

describe('configuration', () => {
  it.each([
    ['no endpoint', { endpoint: undefined }],
    ['no key', { key: '' }],
    ['plain http', { endpoint: 'http://collector.example.com/v1/hits' }],
    ['not a URL', { endpoint: 'collector' }],
    ['credentials in the URL', { endpoint: 'https://user:pass@collector.example.com/' }],
    ['a key that no header can carry', { key: 'bad\nkey-secret' }],
  ])('does nothing and logs one line: %s', async (_name, options) => {
    const reporter = createReporter({ endpoint: ENDPOINT, key: KEY, ...options }, { fetch: fakeFetch as typeof fetch })
    expect(reporter).toBeNull()
    finish('/a')
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(bodies).toEqual([])
    expect(log).toHaveLength(1)
    expect(log[0]).not.toContain(KEY)
    expect(log[0]).not.toContain('secret')
    expect(log[0]).not.toContain('pass')
  })

  it.each(['http://localhost:9/x', 'http://127.0.0.1:9/x', 'http://[::1]:9/x'])('accepts plain http for %s', (endpoint) => {
    start({ endpoint })
  })
})

describe('reportAiVisits', () => {
  let servers: Server[] = []

  afterEach(async () => {
    for (const server of servers) await new Promise((resolve) => server.close(resolve))
    servers = []
  })

  const listen = async (handler: Parameters<typeof createServer>[1]) => {
    const server = createServer(handler)
    servers.push(server)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
  }

  const get = (port: number, path: string) =>
    new Promise<number>((resolve, reject) => {
      httpRequest({ port, host: '127.0.0.1', path, headers: { 'user-agent': BOT }, agent: false }, (response) => {
        response.resume()
        response.on('end', () => resolve(response.statusCode ?? 0))
      })
        .on('error', reject)
        .end()
    })

  it('subscribes once when called twice and reports a real response', async () => {
    const received: Body[] = []
    const collector = await listen((request, response) => {
      let text = ''
      request.on('data', (chunk) => {
        text += chunk
      })
      request.on('end', () => {
        received.push(JSON.parse(text) as Body)
        response.writeHead(204).end()
      })
    })
    const site = await listen((_request, response) => {
      response.writeHead(410).end('gone')
    })
    const interval = vi.spyOn(globalThis, 'setInterval')

    const options = { endpoint: `http://127.0.0.1:${collector}/`, key: KEY }
    reportAiVisits(options)
    reportAiVisits(options)
    expect(interval).toHaveBeenCalledTimes(1)

    await expect(get(site, '/gone?q=1')).resolves.toBe(410)
    await tick()
    await vi.waitFor(() => expect(received.flatMap((body) => body.hits).length).toBeGreaterThan(0))
    // A second subscription would report the response twice.
    expect(received.flatMap((body) => body.hits)).toHaveLength(1)
    expect(received.at(-1)?.hits[0]).toMatchObject({ status: 410, path: '/gone', ua: BOT })
  })
})

describe('shutdown', () => {
  const listeners = process.listeners('SIGTERM')

  beforeEach(() => {
    process.removeAllListeners('SIGTERM')
  })

  afterEach(() => {
    process.removeAllListeners('SIGTERM')
    for (const listener of listeners) process.on('SIGTERM', listener)
  })

  it.each([
    ['nobody else handles the signal', false, 1],
    ['the server handles it', true, 0],
  ])('flushes on SIGTERM and raises it again only if needed: %s', async (_name, handled, raised) => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    start()
    if (handled) process.on('SIGTERM', () => {})
    finish('/a')
    process.emit('SIGTERM')
    await vi.advanceTimersByTimeAsync(100)
    expect(paths(bodies[0])).toEqual(['/a'])
    expect(kill).toHaveBeenCalledTimes(raised)
  })
})
