# AI visits

`ox-payload-site-kit/ai-hits` tells a collector which pages AI assistants and search crawlers asked the site for, and
what the server answered. It listens to Node's `http.server.response.finish` diagnostics channel, so it sees the final
status of everything the Next server answers, prerendered pages and static files included.

## Setup

```ts
// instrumentation.ts, next to `app/` (or inside `src/`)
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { reportAiVisits } = await import('ox-payload-site-kit/ai-hits')
    reportAiVisits({ endpoint: process.env.AI_HITS_ENDPOINT, key: process.env.AI_HITS_KEY })
  }
}
```

Both variables are read by the running server, not at build time. Without them the module logs one line and does
nothing.

| Option          | Default         | Meaning                                                                |
| --------------- | --------------- | ---------------------------------------------------------------------- |
| `endpoint`      | none            | Full URL of the collector. HTTPS; plain HTTP only for localhost        |
| `key`           | none            | Bearer key                                                             |
| `agents`        | `defaultAgents` | Which user agents may leave the site, as `{ id, userAgentTokens }`     |
| `addressHeader` | `x-real-ip`     | Header holding the visitor address. In a list, the last entry is taken |

Set the address header to one your own proxy overwrites. A header the proxy passes through unchanged is whatever the
client claims.

## What leaves the site

Only requests whose declared user agent contains a token of a listed agent. Of anybody else nothing but the user agent
is read, and nothing is kept. `/_next/` assets are skipped; `robots.txt` and sitemaps are reported. A path is sent
without its query string and fragment, as the visitor asked for it: `basePath` and the locale stay in it.

A secret that is part of the path itself, such as the token of a password reset link, is reported like any other path
when a listed agent asks for it.

Blank entries in `userAgentTokens` are ignored. A list without a single token reports nothing.

## What it cannot see

- A request a cache or web server in front of Next answers by itself.
- A request the client abandons before the response is finished.
- Hits still in memory when the process stops: up to the last 10 seconds, more during a collector outage. A flush is
  tried on `SIGTERM`, but `next start` and a standalone server exit on the same signal without waiting for it, so
  expect these hits to be lost on a restart or deploy. The gap shows as the time between the last `to` and the new
  process's `started_at`.

A rewrite to an absolute URL whose host the server does not take for its own is fetched over the network. Such a
request is answered twice and reported twice: the address the visitor asked for and the rewrite target. In `proxy.ts`,
build rewrite targets from `request.nextUrl.clone()`, not from `request.url`.

The module never delays or changes a response. It holds at most 1000 hits; past that the oldest is dropped and counted.

## Wire format

```http
POST <endpoint>
Authorization: Bearer <key>
Content-Type: application/json
```

```json
{
  "v": 1,
  "sender": { "id": "1f0c2a0e-5a1b-4c3e-9a8e-1a2b3c4d5e6f", "started_at": "2030-01-01T00:00:00.000Z", "dropped": 0 },
  "from": "2030-01-01T00:00:00.000Z",
  "to": "2030-01-01T00:00:10.000Z",
  "hits": [
    {
      "id": "9b2f7c11-0d4e-4f0a-8c55-6a7b8c9d0e1f",
      "at": "2030-01-01T00:00:04.210Z",
      "status": 200,
      "path": "/guide",
      "ua": "Mozilla/5.0 (compatible; ClaudeBot/1.0)",
      "address": "203.0.113.7"
    }
  ]
}
```

- `sender.id` is made at process start. `sender.dropped` counts hits lost since then.
- `from` and `to` are the span the body covers without a gap. `from` is the last acknowledged `to`, or `started_at`.
  `to` is the moment of the flush. An empty `hits` is valid and serves as the heartbeat: a body is sent at least hourly.
- A body holds at most 500 hits and 256 KiB. When the buffer holds more, several bodies are sent in order; all but the
  last have `to` equal to `from`.
- `id` is made when the hit is captured and is the same in every retry, so the server ignores repeats.
- `at` is when the response finished. `path` has at most 200 characters, `ua` at most 300.
- `address` is left out when the header is missing or does not hold an IP address.

| Answer        | The sender                                                                       |
| ------------- | -------------------------------------------------------------------------------- |
| 204           | forgets the hits (any 2xx is read the same way; answer duplicates like new ones) |
| 400           | drops that batch, counts it in `dropped`, logs one line                          |
| 401, 403      | stops until the process restarts, logs one line                                  |
| 413           | halves the batch and retries; a single hit that is still too large is dropped    |
| 429, 5xx      | backs off (10 s, doubling to 5 min) and retries with the same ids                |
| anything else | as 429; network errors and no answer within 3 s too. Redirects are not followed  |
