# Stored pages

A public page is rendered once and handed to every visitor. It is rendered again when an editor changes something it shows,
or when its lifetime ends. Everything else (a filter, a search, an editor's draft preview, a path you did not list) is
rendered per request as before, so a page you leave out is slow, never wrong.

| Import                              | What it is                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `ox-payload-site-kit/pages`         | The reads of § 3, `pageLifetime`, `pageTags`, `pageUntil`, `pageFailed`, and `twinOf` of § 4 |
| `ox-payload-site-kit/pages/proxy`   | `storedPage`: which request gets the stored page                                             |
| `ox-payload-site-kit/pages/config`  | `withStoredPages`                                                                            |
| `ox-payload-site-kit/pages/handler` | Next's cache handler. `withStoredPages` points at it; you do not import it                   |

Two processes may share the volume while a new version takes over from the old one: each has a store of its own and hears
within a second which tags an editor's save has retired in the other, then treats them as it treats its own (a list tag
retired with `'max'` at most once in five minutes). So the new version can draw its pages before it is given readers. For
this both need the volume: a process that cannot write to it neither tells nor hears.

## 1. Config

```ts
// next.config.ts
import { withPayload } from '@payloadcms/next/withPayload'
import { withStoredPages } from 'ox-payload-site-kit/pages/config'

export default withStoredPages(withPayload(nextConfig))
```

It sets `cacheHandler` and `expireTime` (a week: an older page is never shown again) unless you set them yourself. The
handler is traced into the standalone output with nothing else to configure.

## 2. A volume and `PAGE_CACHE_DIR`

```dockerfile
# in the runner stage, before USER
RUN mkdir -p /app/page-cache && chown node:node /app/page-cache
ENV PAGE_CACHE_DIR=/app/page-cache
```

```yaml
services:
  web:
    volumes:
      - page-cache:/app/page-cache
volumes:
  page-cache:
```

- The directory belongs to this site alone: **whatever no process of the site keeps alive is removed**, the store of a
  version that was replaced five minutes after it stopped. Leave room for two, and for more where a failing version is
  started again and again.
- It must exist. When it cannot be read or written, pages are kept in memory only and the log says `page cache: … failed`.
- Set it in production. Unset (a build, a laptop), Next keeps pages in `.next/`, where they outlive a restart while the
  knowledge of what was retired does not.

## 3. Cached reads

A stored page lives by the cached reads it made: their `tags` retire it and the shortest `revalidate` ends it. A plain
`payload.find` in a stored page carries neither.

```ts
import { boundedRead, cachedRead, keptRead, pageTags } from 'ox-payload-site-kit/pages'

// One document. `unstable_cache`, safe against Next answering `undefined` during a publish.
const post = (slug: string) => cachedRead(() => findPost(slug), ['post', slug], { tags: [`posts_${slug}`] })()
// A list of the whole site that every page reads: kept once in memory and shared, so never change it in place.
const titles = keptRead(findTitles, ['titles'], { revalidate: 3600, tags: ['posts_list'] })
// A read that may outgrow Next's 2 MB entry limit: then it is served uncached and logged.
const index = boundedRead(findIndex, ['index'], { revalidate: 3600, tags: ['posts_list'] })

// In a page, for a read that carries no tags of its own:
await pageTags(['posts_list'])
```

A read that answers `undefined` (`docs[0]` of an unknown address) comes back from `cachedRead` as `null`.

- Call `pageTags` before the read it covers and before `notFound()`: what is called after them never runs for a missing page.

### Lists of thousands of rows

One `payload.find` of thousands of rows is built in one go, and until it is done the process answers nobody.

```ts
import { sql } from '@payloadcms/db-postgres'
import { forgetRows, keptRows, readWhole } from 'ox-payload-site-kit/pages'

// All of them, a hundred at a time: the requests that come meanwhile go first.
const all = await readWhole<Post>(payload, { collection: 'posts', where: { _status: { equals: 'published' } } })

// Kept in memory, and only the rows saved since the last time are read. The query says which rows the list holds, in its order.
const marks = sql`SELECT id, updated_at FROM posts WHERE _status = 'published' ORDER BY created_at DESC`
const posts = await keptRows<Post>(payload, 'posts', { collection: 'posts', marks })
```

Neither names a tag or a lifetime: call them inside a `keptRead`, or `pageTags` beside them.

`keptRows` needs Postgres. Its rows are shared, like those of `keptRead`: copy one before changing it. Call `forgetRows()` where rows
change and `updated_at` does not: in `afterDelete`, and after direct SQL. It works in its own process, so a script asks the site to do it
(a route of yours). Payload calls `afterDelete` before it commits: a list read at that very moment keeps the old references until the next day.
In other long work, `await othersFirst()` now and then.

### When a read fails

A page drawn while the database was away must not keep the gap for its whole life. So:

- **A read throws when it fails.** `null` means «does not exist»: it would replace the stored page with a 404.
- **What the page cannot do without is not caught.** The render fails, Next keeps the older page and tries again.
- **What it can do without goes through `optionalRead`**, never through a `catch` of your own:

```ts
const shelf = await optionalRead('shelf of the post', () => payload.find({ collection: 'posts', limit: 4 }), null)
```

The page is drawn with the fallback, the log says so, and the page is drawn again in five minutes instead of at the end of its
life. `cachedRead`, `keptRead` and `boundedRead` shorten the page by themselves, also when Next hides the failure by handing out
the older answer. Where you must catch an error yourself, call `await pageFailed()` there.

`optionalRead` belongs around a cached read, not inside one: inside, the answer would be stored with the part missing. A cached
read that has its answer and must not have it stored throws `new Unstored(reason, answer)`: the caller gets the answer.

### The end of a page

A page that depends on the clock or on data with no publish hook says so: `await pageLifetime(600)` renders it anew
after ten minutes (a visitor may see the old one once), and `await pageUntil(date)` never shows it after that moment.
When many pages share the moment (midnight), `await pageUntil(date, 86_400)` lets each be shown for a day more while it is drawn anew,
so its visitors do not all wait at once.

## 4. Twin routes

One folder holds a `force-static` twin of every page to be stored. A twin needs a dynamic segment, even for `/`
(`ready/home/[of]`): a route without one is rendered by `next build`, which has no database.

```tsx
// app/(frontend)/ready/layout.tsx
export const revalidate = 3600 // the longest a stored page lives when nothing it read says less

export default function ReadyLayout({ children }: { children: React.ReactNode }) {
  return children
}
```

```tsx
// app/(frontend)/ready/posts/[slug]/page.tsx
import { twinOf } from 'ox-payload-site-kit/pages'
import * as page from '../../../posts/[slug]/page'

export const dynamic = 'force-static'

const twin = twinOf(page)
export const generateMetadata = twin.generateMetadata
export default twin.Page
```

The twin sees empty `searchParams`, `cookies()` and `headers()`; `twinOf(page, { view: 'all' })` gives it one fixed query.
Keep one page per route file, or each sends its reader the styles and scripts of the others. Whatever a visitor's cookie
decides (a theme, a sign-in state) has to happen in the browser.

A twin takes the page component, `generateMetadata` and `metadata`, nothing else. It does not get the original's `viewport` or
`generateViewport`, nor the `layout.tsx` and `opengraph-image` files beside it: repeat them in the twin folder if the page needs them.
And the twin is another route than the address shows: Next warns that `usePathname()` in the server render may not match the
browser's path (it may see `/ready/…`), so let nothing that is hydrated depend on it.

## 5. Proxy

```ts
// proxy.ts
import { type NextRequest, NextResponse } from 'next/server'
import { storedPage } from 'ox-payload-site-kit/pages/proxy'

// A slug must be there: `/posts/` itself has no twin here.
const pathFor = (pathname: string, search: URLSearchParams) =>
  !search.size && /^\/posts\/[^/]+\/?$/.test(pathname) ? `/ready${pathname}` : null

export function proxy(request: NextRequest) {
  // The twins have no address of their own.
  if (request.nextUrl.pathname.startsWith('/ready/')) return NextResponse.redirect(new URL('/', request.url), 308)
  return storedPage(request, { host: 'example.com', pathFor }) ?? NextResponse.next()
}
```

`pathFor` must answer null for a query it does not serve from a twin: the twin does not see the query, so a filtered
address would get the unfiltered page. Tracking marks (`fbclid`, `ysclid`, `_rsc` and the like) are removed before it is
asked; campaign marks (`utm_*`, `yclid`) are not, so such a link is rendered per request: a page that has moved hands them on to its
new address, which a stored redirect cannot. A busy campaign is better served by the server in front: ask the site for the address
without its marks, and put them back on the `Location` of a redirect. Draft previews, writes and other hosts never reach a twin.

Behind a server started with `HOSTNAME=127.0.0.1` Next takes the rewrite for another host and fetches it over the network
(the line above then redirects to `/`). Use `0.0.0.0` or `localhost`.

## 6. Remove `force-dynamic` above the twins

Delete `export const dynamic = 'force-dynamic'` from every layout above the twin folder: a twin under such a layout answers
500. A page route that is rendered per request may keep its own, which also keeps `next build` from rendering it without a
database. `draftMode()` in a layout can stay.

## 7. Publish hooks

Retire, in `afterChange` and `afterDelete`, every tag the site's reads use. Retire by tag only: `revalidatePath` of the public
path does not reach the twin, which is stored under its own.

```ts
import { revalidateTag } from 'next/cache'

revalidateTag(`posts_${doc.slug}`, { expire: 0 }) // the document: at once. After a rename, the old slug too.
revalidateTag('posts_list', 'max') // lists: at once, then at most once in five minutes for a run of saves
```

Data that another service writes has no hook here. `changeWatch` asks for a digest per key every so often and hands on the keys that
changed, so that their tags can be retired; what it could not read or hand on, it finds again at the next turn. `revalidateTag` works only
inside a request: let `handOver` post the tags to a route of the site that checks a secret and calls it. Until `health` says the
watch works, keep the pages that show such data short-lived (`pageLifetime`).

A page retired with `'max'` may be shown once more while it is rendered anew; one retired with `{ expire: 0 }` is not.

## 8. Check it

```sh
curl -sI https://example.com/posts/a | grep -i x-nextjs-cache # MISS
curl -sI https://example.com/posts/a | grep -i x-nextjs-cache # HIT
```

Publish a change to that post and ask again: the new text is in the first answer, then `HIT`. A request with an unknown query or a
draft cookie has no `x-nextjs-cache` header. A 404 or a redirect is not stored for an address that never had a page; a page that
was deleted or moved is replaced by it.

A shared cache or CDN in front of the site must not cache these pages. Next sends them with `Cache-Control: s-maxage=…`, which
invites it to, and no publish hook reaches its copy: override the header there, or bypass the cache for pages.
