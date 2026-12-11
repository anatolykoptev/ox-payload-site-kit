/**
 * JSON-LD helpers: pruning of empty values, `@graph` assembly, small builders
 * for the pages a site publishes, and safe serialisation.
 *
 * Node shapes follow schema-dts (Apache-2.0, already a dependency of this
 * package). See docs/t2-prior-art.md for the npm helpers that were checked and
 * why the prune/graph behaviour is implemented here.
 *
 * `prune` only cleans empty values; it never moves nodes. `graphLd` is the only
 * place a graph wrapper is spliced, and only when the wrapper is a top-level
 * item whose `@context` is absent or equal to `https://schema.org`. A wrapper
 * under an ordinary property stays nested, pruned, with its own `@graph`.
 */

import type { BreadcrumbList, CollectionPage, FAQPage, WebPage, WebSite } from 'schema-dts'

export interface GraphLdDocument {
  '@context': string
  '@graph': unknown[]
}

export interface BreadcrumbItemInput {
  name: string
  url: string
}

export interface FaqItemInput {
  question: string
  answer: string
}

export interface CollectionPageItemInput {
  name: string
  url: string
}

export interface CollectionPageLdInput {
  name?: string
  url?: string
  items?: readonly CollectionPageItemInput[]
  description?: string
  [key: string]: unknown
}

export interface WebPageLdInput {
  name?: string
  url?: string
  description?: string
  [key: string]: unknown
}

export interface WebSiteLdInput {
  name?: string
  url?: string
  description?: string
  [key: string]: unknown
}

const SCHEMA_CONTEXT = 'https://schema.org'
const EMPTY = Symbol('empty')

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const isDeepEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, index) => isDeepEqual(entry, b[index]))
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false
  const aRecord = a as Record<string, unknown>
  const bRecord = b as Record<string, unknown>
  const aKeys = Object.keys(aRecord)
  if (aKeys.length !== Object.keys(bRecord).length) return false
  return aKeys.every((key) => Object.hasOwn(bRecord, key) && isDeepEqual(aRecord[key], bRecord[key]))
}

const hasContext = (value: Record<string, unknown>): boolean =>
  value['@context'] !== null && value['@context'] !== undefined && value['@context'] !== ''

const pruneValue = (value: unknown): unknown => {
  if (value === null || value === undefined || value === '') return EMPTY

  if (Array.isArray(value)) {
    const entries = value.map(pruneValue).filter((entry) => entry !== EMPTY)
    return entries.length > 0 ? entries : EMPTY
  }

  if (!isRecord(value)) return value

  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    const cleaned = pruneValue(entry)
    if (cleaned !== EMPTY) out[key] = cleaned
  }
  return Object.keys(out).length > 0 ? out : EMPTY
}

/**
 * Remove null, undefined, '' and empty arrays/objects recursively (keeping
 * meaningful falsy values such as 0 and false). Graph wrappers are left where
 * they are and pruned like any other object.
 */
export function prune(value: unknown): unknown {
  const result = pruneValue(value)
  if (result !== EMPTY) return result
  // A root container that prunes to nothing keeps its shape, so it still serialises as JSON.
  if (Array.isArray(value)) return []
  if (isRecord(value)) return {}
  return undefined
}

// A wrapper holds only `@graph` (and optionally `@context`). An object with any other key is a
// node that happens to carry a graph: it is appended whole, so its own properties are never lost.
const WRAPPER_KEYS = new Set(['@context', '@graph'])
const isGraphWrapper = (value: unknown): value is Record<string, unknown> & { '@graph': unknown[] } =>
  isRecord(value) && Array.isArray(value['@graph']) && Object.keys(value).every((key) => WRAPPER_KEYS.has(key))

const collectGraph = (values: readonly unknown[], out: unknown[]): void => {
  for (const value of values) {
    if (value === null || value === undefined) continue

    // A list in a graph position is a list of nodes (e.g. two helpers' outputs combined): flatten it.
    if (Array.isArray(value)) {
      collectGraph(value, out)
      continue
    }

    if (isGraphWrapper(value) && (!hasContext(value) || isDeepEqual(value['@context'], SCHEMA_CONTEXT))) {
      collectGraph(value['@graph'], out)
      continue
    }

    const cleaned = pruneValue(value)
    if (cleaned !== EMPTY) out.push(cleaned)
  }
}

/**
 * Wrap nodes in a schema.org `@graph` document. Top-level graph wrappers whose
 * `@context` is absent or `https://schema.org` are spliced; a wrapper with a
 * different `@context` is kept whole. Every appended item is pruned, and items
 * that prune to nothing are dropped.
 */
export function graphLd(nodes: readonly unknown[]): GraphLdDocument {
  const list: readonly unknown[] = Array.isArray(nodes) ? nodes : [nodes]
  const graph: unknown[] = []
  collectGraph(list, graph)
  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': graph,
  }
}

function prunedNode<T>(node: Record<string, unknown>): T {
  return prune(node) as T
}

const isNonBlankString = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const breadcrumbListItem = (item: BreadcrumbItemInput, position: number): Record<string, unknown> => ({
  '@type': 'ListItem',
  position,
  name: item.name,
  item: item.url,
})

const collectionListItem = (item: CollectionPageItemInput, position: number): Record<string, unknown> => ({
  '@type': 'ListItem',
  position,
  name: item.name,
  item: { '@id': item.url },
})

/** Build a BreadcrumbList node from ordered `{ name, url }` items, or null when fewer than two usable entries remain. */
export function breadcrumbLd(items: readonly BreadcrumbItemInput[]): BreadcrumbList | null {
  const list: readonly BreadcrumbItemInput[] = Array.isArray(items)
    ? items
    : ((items as { items?: readonly BreadcrumbItemInput[] } | null)?.items ?? [])
  const usable = list.filter((item) => !!item && isNonBlankString(item.name) && isNonBlankString(item.url))
  if (usable.length < 2) return null
  return prunedNode<BreadcrumbList>({
    '@type': 'BreadcrumbList',
    itemListElement: usable.map((item, index) => breadcrumbListItem(item, index + 1)),
  })
}

/** Build a FAQPage node from `{ question, answer }` pairs, or null when no usable pair remains. */
export function faqPageLd(qa: readonly FaqItemInput[]): FAQPage | null {
  const list: readonly FaqItemInput[] = Array.isArray(qa)
    ? qa
    : ((qa as { qa?: readonly FaqItemInput[] } | null)?.qa ?? (qa as { items?: readonly FaqItemInput[] } | null)?.items ?? [])
  const usable: { question: string; answer: string }[] = []
  for (const item of list) {
    const record = (item ?? {}) as unknown as Record<string, unknown>
    const question: unknown = record.question ?? record.name
    const answer: unknown = record.answer ?? record.text
    if (isNonBlankString(question) && isNonBlankString(answer)) usable.push({ question, answer })
  }
  if (usable.length === 0) return null
  return prunedNode<FAQPage>({
    '@type': 'FAQPage',
    mainEntity: usable.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  })
}

const nodeFromFields = (type: string, input: WebPageLdInput | WebSiteLdInput | string, url?: string): Record<string, unknown> => {
  const fields: Record<string, unknown> = typeof input === 'string' ? { name: input, ...(url === undefined ? {} : { url }) } : { ...input }
  const node: Record<string, unknown> = { '@type': type }
  for (const [key, value] of Object.entries(fields)) {
    if (key === '@type' || key === '@context') continue
    node[key] = value
  }
  return node
}

/**
 * Build a WebPage node. Accepts a fields object (`{ name, url, description, … }`)
 * or the shorthand `(name, url)`; extra fields pass through and are pruned.
 */
export function webPageLd(input: WebPageLdInput | string, url?: string): WebPage {
  return prunedNode<WebPage>(nodeFromFields('WebPage', input, url))
}

/**
 * Build a WebSite node. Accepts a fields object (`{ name, url, description, … }`)
 * or the shorthand `(name, url)`; extra fields pass through and are pruned.
 */
export function websiteLd(input: WebSiteLdInput | string, url?: string): WebSite {
  return prunedNode<WebSite>(nodeFromFields('WebSite', input, url))
}

/** Build a CollectionPage node whose items form an ItemList `mainEntity`. */
export function collectionPageLd(input: CollectionPageLdInput): CollectionPage {
  const { items, ...fields } = input ?? {}
  const node: Record<string, unknown> = { '@type': 'CollectionPage' }
  for (const [key, value] of Object.entries(fields)) {
    if (key === '@type' || key === '@context') continue
    node[key] = value
  }
  if (items && items.length > 0) {
    node.mainEntity = {
      '@type': 'ItemList',
      itemListElement: items.map((item, index) => collectionListItem(item, index + 1)),
    }
  }
  return prunedNode<CollectionPage>(node)
}

/**
 * Serialise for embedding in HTML: JSON with `<` escaped as a unicode escape, so a value
 * can never close the surrounding script element.
 */
export function jsonLdString(value: unknown): string {
  return (JSON.stringify(value) ?? '').replace(/</g, '\\u003c')
}
