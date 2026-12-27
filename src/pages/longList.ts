import type { CollectionSlug, Payload, Where } from 'payload'

/** Rows per read. A hundred are a few hundredths of a second of the one thread that answers everybody. */
const BATCH = 100
/** Every row is read anew after a day. A write that told nobody shows by then, or a day later on a list built just before. */
const WHOLE_MS = 86_400_000
const PUBLISHED: Where = { _status: { equals: 'published' } }

/** In a long piece of work: lets the requests that came meanwhile go first. */
export const othersFirst = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

type Row = { createdAt?: string; id: number }
export type Whole = { collection: CollectionSlug; overrideAccess?: boolean; select?: Record<string, unknown>; where: Where }

/**
 * Every row of a large collection, a few at a time. One `find` of thousands is built in one go: Payload runs its read hooks as promises that
 * never let the event loop turn, so each save stopped a whole site for ten seconds. Between two batches the process answers everybody else. A
 * walk by id, so a row withdrawn on the way moves no other; the order is Payload's own (newest first).
 */
export async function readWhole<T extends { id: number }>(
  payload: Pick<Payload, 'find'>,
  { collection, overrideAccess = true, select, where }: Whole,
): Promise<T[]> {
  const rows: (Row & T)[] = []
  for (let last: number | undefined; ; ) {
    const { docs } = await payload.find({
      collection,
      depth: 0,
      draft: false,
      limit: BATCH,
      overrideAccess,
      pagination: false,
      sort: 'id',
      ...(select && { select: { ...select, createdAt: true } as never }),
      where: last === undefined ? where : { and: [where, { id: { greater_than: last } }] },
    })
    rows.push(...(docs as unknown as (Row & T)[]))
    if (docs.length < BATCH) break
    last = rows[rows.length - 1].id
  }
  rows.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
  return !select || 'createdAt' in select ? rows : rows.map(({ createdAt: _, ...row }) => row as unknown as T)
}

type Kept = { rows: Map<number, { at: string; row: unknown }>; since: number }
/** One shelf for the process: a route and its stored twin load this file from different bundles. */
const shelf = globalThis as { __keptRows?: Map<string, Kept> }

/**
 * For a write that moves no `updated_at`: one past the CMS, or a deleted document whose references the database takes out of the rows that
 * named it. Another shelf, not an emptied one: a read that is still running puts its old rows on the one nobody looks at.
 */
export const forgetRows = (): void => {
  shelf.__keptRows = new Map()
}

export type KeptList<T> = {
  collection: CollectionSlug
  /** What the list may hold of a row: access is overridden. */
  keep?: (row: T) => T
  /** Which rows the list holds, in its order, and when each was last saved: an SQL query of `id` and `updated_at`. */
  marks: unknown
  select?: Record<string, unknown>
}

/**
 * The published rows of a long list, of which only the changed ones are read. A saved document retires every list it may be in, and each would
 * read all of its rows again: 23,000 of them for one save, on the one thread that answers the readers. Here one query says which rows there
 * are and when they were saved, and only a row with another date is read (depth 0). Postgres, with Payload's own numeric ids.
 *
 * `name` is the list's own in the whole process. The rows are SHARED between everybody who asks: copy one before changing it. A row saved between
 * the two queries is kept under its older date, so the next read takes it again. A write that moves no date calls `forgetRows`.
 */
export async function keptRows<T extends { id: number }>(
  payload: Pick<Payload, 'db' | 'find'>,
  name: string,
  { collection, keep = (row) => row, marks, select }: KeptList<T>,
): Promise<T[]> {
  shelf.__keptRows ??= new Map()
  // Taken once, at the start: `forgetRows` puts another in its place.
  const lists = shelf.__keptRows
  const found = lists.get(name)
  const kept: Kept = found && Date.now() - found.since < WHOLE_MS ? found : { rows: new Map(), since: Date.now() }
  const { drizzle } = payload.db as unknown as {
    drizzle: { execute: (query: unknown) => Promise<{ rows: { id: number | string; updated_at: unknown }[] }> }
  }
  const listed = (await drizzle.execute(marks)).rows.map(({ id, updated_at }) => {
    if (updated_at == null) throw new Error(`keptRows: the query of "${name}" gives no updated_at`)
    return { at: String(updated_at), id: Number(id) }
  })
  const changed = listed.filter(({ at, id }) => kept.rows.get(id)?.at !== at)
  const fresh = new Map<number, T>()
  for (let from = 0; from < changed.length; from += BATCH) {
    const ids = changed.slice(from, from + BATCH).map(({ id }) => id)
    const { docs } = await payload.find({
      collection,
      depth: 0,
      draft: false,
      limit: BATCH,
      overrideAccess: true,
      pagination: false,
      ...(select && { select: select as never }),
      where: { and: [PUBLISHED, { id: { in: ids } }] },
    })
    for (const doc of docs as unknown as T[]) fresh.set(doc.id, keep(doc))
  }
  const rows: Kept['rows'] = new Map()
  for (const { at, id } of listed) {
    const before = kept.rows.get(id)
    const row = fresh.get(id) ?? (before?.at === at ? before.row : undefined)
    // Withdrawn between the two queries: gone.
    if (row) rows.set(id, { at, row })
  }
  lists.set(name, { rows, since: kept.since })
  return [...rows.values()].map(({ row }) => row as T)
}
