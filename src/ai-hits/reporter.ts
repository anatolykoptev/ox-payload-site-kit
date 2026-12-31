import { randomUUID } from 'node:crypto'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { type AiAgent, defaultAgents } from './agents.js'

/** Options of {@link reportAiVisits}. */
export interface ReportAiVisitsOptions {
  /** Full URL that receives the batches. HTTPS, or HTTP on localhost. */
  endpoint: string | undefined
  /** Sent as `Authorization: Bearer <key>`. */
  key: string | undefined
  /** Which user agents may leave the site. Replaces {@link defaultAgents}. */
  agents?: readonly AiAgent[]
  /** Request header that holds the visitor address, set by the proxy in front of the site. Default `x-real-ip`. */
  addressHeader?: string
}

export interface Reporter {
  flush(): Promise<void>
  stop(): void
}

interface Hit {
  id: string
  at: string
  status: number
  path: string
  ua: string
  address?: string
}

const CHANNEL = 'http.server.response.finish'
const MAX_BUFFERED = 1000
const MAX_HITS = 500
const MAX_BYTES = 256 * 1024
const TIMEOUT_MS = 3000
const TICK_MS = 10_000
// One tick short of an hour, so the heartbeat is never later than hourly.
const HEARTBEAT_MS = 3_600_000 - TICK_MS
const MAX_BACKOFF_MS = 300_000

const warn = (line: string) => console.warn(`[ai-hits] ${line}`)

// Never the error message: a rejected header value is quoted in it, key included.
const errorName = (error: unknown) => {
  const { name, cause } = error as { name?: string; cause?: { code?: string } }
  return [name, cause?.code].filter(Boolean).join(' ')
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function configProblem(endpoint: string | undefined, key: string | undefined): string | null {
  if (!endpoint || !key) return 'no endpoint or key configured'
  if (!URL.canParse(endpoint)) return 'the endpoint is not a URL'
  const { protocol, hostname, username, password } = new URL(endpoint)
  if (protocol !== 'https:' && !(protocol === 'http:' && LOCAL_HOSTS.has(hostname))) return 'the endpoint must use https'
  if (username || password) return 'the endpoint must not carry credentials'
  if (!/^[\x21-\x7e]+$/.test(key)) return 'the key has characters a header cannot carry'
  return null
}

// The path only: query strings and fragments can hold tokens and never leave the site.
function pathOf(url: string): string | null {
  const path = url.startsWith('/') ? url : URL.canParse(url) ? new URL(url).pathname : null
  return path === null ? null : (path.split(/[?#]/, 1)[0] as string).slice(0, 200)
}

function addressOf(value: string | string[] | undefined): string | undefined {
  // In a list the last entry is the one the nearest proxy added; earlier ones are the client's claim.
  const last = String(value ?? '')
    .split(',')
    .at(-1)
    ?.trim()
  return last && isIP(last) ? last : undefined
}

export function createReporter(options: ReportAiVisitsOptions, deps: { fetch?: typeof fetch } = {}): Reporter | null {
  const { endpoint, key, agents = defaultAgents, addressHeader = 'x-real-ip' } = options
  const problem = configProblem(endpoint, key)
  if (problem) {
    warn(`not reporting: ${problem}`)
    return null
  }

  const tokens = agents.flatMap((agent) => agent.userAgentTokens.map((token) => token.toLowerCase()))
  const header = addressHeader.toLowerCase()
  const sender = { id: randomUUID(), started_at: new Date().toISOString() }
  const queue: Hit[] = []
  let dropped = 0
  let from = sender.started_at
  let inFlight = 0
  let current: Promise<void> | null = null
  let stopped = false
  let failures = 0
  let retryAt = 0
  let acceptedAt = 0
  let batchLimit = MAX_HITS

  const onFinish = (message: unknown) => {
    // Runs inside the server's own call stack: a throw here would reach `uncaughtException`.
    try {
      if (stopped) return
      const { request, response } = message as { request: IncomingMessage; response: ServerResponse }
      const ua = request.headers['user-agent']
      if (!ua) return
      const lower = ua.toLowerCase()
      if (!tokens.some((token) => lower.includes(token))) return
      const path = pathOf(request.url ?? '')
      if (path === null || path.includes('/_next/')) return
      // The oldest hit that is not part of the request in flight makes room.
      if (queue.length >= MAX_BUFFERED) {
        queue.splice(inFlight, 1)
        dropped++
      }
      queue.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        status: response.statusCode,
        path,
        ua: ua.slice(0, 300),
        address: addressOf(request.headers[header]),
      })
    } catch {
      dropped++
    }
  }

  const backOff = () => {
    failures++
    retryAt = Date.now() + Math.min(TICK_MS * 2 ** (failures - 1), MAX_BACKOFF_MS)
  }

  const drop = (count: number, reason: string) => {
    queue.splice(0, count)
    dropped += count
    warn(`${reason}; dropped ${count} hits`)
  }

  const nextBatch = () => {
    let count = Math.min(batchLimit, queue.length)
    for (;;) {
      // Only the body that empties the buffer moves `to` forward: the others do not yet cover the span.
      const last = count === queue.length
      const to = last ? new Date().toISOString() : from
      const body = JSON.stringify({ v: 1, sender: { ...sender, dropped }, from, to, hits: queue.slice(0, count) })
      if (count <= 1 || Buffer.byteLength(body) <= MAX_BYTES) return { count, last, to, body }
      count = Math.floor(count * 0.75)
    }
  }

  /** Sends one body. True when the next one should follow at once. */
  const sendBatch = async (): Promise<boolean> => {
    const { count, last, to, body } = nextBatch()
    inFlight = count
    let status: number
    try {
      const response = await (deps.fetch ?? fetch)(endpoint as string, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body,
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      status = response.status
      await response.body?.cancel()
    } catch (error) {
      if (failures === 0) warn(`report failed (${errorName(error)}); retrying`)
      backOff()
      return false
    } finally {
      inFlight = 0
    }
    if (status >= 200 && status < 300) {
      queue.splice(0, count)
      from = to
      acceptedAt = Date.now()
      failures = 0
      retryAt = 0
      if (queue.length === 0) batchLimit = MAX_HITS
      // Hits that arrive during a send wait for the next tick.
      return !last
    }
    if (status === 401 || status === 403) {
      warn(`endpoint answered ${status}; sending stopped until restart`)
      stop()
      return false
    }
    if (status === 413 && count > 1) {
      batchLimit = Math.floor(count / 2)
      return true
    }
    if ((status === 400 || status === 413) && count > 0) drop(count, `endpoint answered ${status}`)
    else if (failures === 0) warn(`report failed (HTTP ${status}); retrying`)
    backOff()
    return false
  }

  const drain = (): Promise<void> => {
    current ??= (async () => {
      try {
        while (!stopped && (await sendBatch())) {}
      } catch (error) {
        warn(`report failed (${errorName(error)}); retrying`)
        backOff()
      } finally {
        current = null
      }
    })()
    return current
  }

  const tick = () => {
    if (stopped || Date.now() < retryAt) return
    if (queue.length === 0 && Date.now() - acceptedAt < HEARTBEAT_MS) return
    void drain()
  }

  const flush = async () => {
    await current
    if (!stopped) await drain()
  }

  const onSigterm = () => {
    // A SIGTERM listener switches off the default exit. When nobody else handles the signal, raise it again.
    const alone = process.listenerCount('SIGTERM') === 0
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, TIMEOUT_MS).unref())
    void Promise.race([flush(), deadline]).finally(() => {
      if (alone) process.kill(process.pid, 'SIGTERM')
    })
  }

  const timer = setInterval(tick, TICK_MS)
  timer.unref()
  subscribe(CHANNEL, onFinish)
  process.prependOnceListener('SIGTERM', onSigterm)

  function stop() {
    stopped = true
    queue.length = 0
    clearInterval(timer)
    unsubscribe(CHANNEL, onFinish)
    process.off('SIGTERM', onSigterm)
  }

  return { flush, stop }
}
