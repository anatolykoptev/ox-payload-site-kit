/**
 * JSON-LD helpers: pruning of empty values, `@graph` assembly, small builders
 * for the pages a site publishes, safe serialisation, and a server component
 * that renders a node as `<script type="application/ld+json">`.
 *
 * Node shapes follow schema-dts (Apache-2.0, already a dependency of this
 * package). See docs/t2-prior-art.md for the npm helpers that were checked and
 * why the prune/splice behaviour is implemented here.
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

type CleanResult = { kind: 'empty' } | { kind: 'value'; value: unknown } | { kind: 'spliced'; values: unknown[] }

const EMPTY: CleanResult = { kind: 'empty' }

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const flattenCleaned = (values: readonly unknown[]): unknown[] => {
  const out: unknown[] = []
  for (const value of values) {
    const cleaned = cleanValue(value)
    if (cleaned.kind === 'value') out.push(cleaned.value)
    else if (cleaned.kind === 'spliced') out.push(...cleaned.values)
  }
  return out
}

const cleanValue = (value: unknown): CleanResult => {
  if (value === null || value === undefined || value === '') return EMPTY

  if (Array.isArray(value)) {
    const values = flattenCleaned(value)
    return values.length > 0 ? { kind: 'value', value: values } : EMPTY
  }

  if (!isRecord(value)) return { kind: 'value', value }

  let graphValues: unknown[] | null = null
  const rest: Record<string, unknown> = {}

  for (const [key, entry] of Object.entries(value)) {
    if (key === '@graph' && Array.isArray(entry)) {
      graphValues = flattenCleaned(entry)
      continue
    }
    const cleaned = cleanValue(entry)
    if (cleaned.kind === 'value') rest[key] = cleaned.value
    else if (cleaned.kind === 'spliced') rest[key] = cleaned.values
  }

  if (graphValues === null) {
    return Object.keys(rest).length > 0 ? { kind: 'value', value: rest } : EMPTY
  }

  const isGraphEnvelope = Object.keys(rest).every((key) => key === '@context')
  if (isGraphEnvelope) {
    return graphValues.length > 0 ? { kind: 'spliced', values: graphValues } : EMPTY
  }

  const values = [...(Object.keys(rest).length > 0 ? [rest] : []), ...graphValues]
  return values.length > 0 ? { kind: 'spliced', values } : EMPTY
}

/**
 * Remove null, undefined, '' and empty arrays/objects recursively (keeping
 * meaningful falsy values such as 0 and false). A nested `@graph` array is not
 * dropped: its nodes are spliced into the enclosing graph — the `@graph` of an
 * enclosing graph document or array — instead of staying nested.
 */
export function prune(value: unknown): unknown {
  if (isRecord(value) && Array.isArray(value['@graph'])) {
    const graphValues = flattenCleaned(value['@graph'])
    const rest: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (key === '@graph') continue
      const cleaned = cleanValue(entry)
      if (cleaned.kind === 'value') rest[key] = cleaned.value
      else if (cleaned.kind === 'spliced') rest[key] = cleaned.values
    }

    const isGraphEnvelope = Object.keys(value).every((key) => key === '@context' || key === '@graph')
    if (isGraphEnvelope) {
      const out: Record<string, unknown> = {}
      if ('@context' in rest) out['@context'] = rest['@context']
      if (graphValues.length > 0) out['@graph'] = graphValues
      return out
    }

    if (graphValues.length === 0) return rest
    return [...(Object.keys(rest).length > 0 ? [rest] : []), ...graphValues]
  }

  const cleaned = cleanValue(value)
  if (cleaned.kind === 'value') return cleaned.value
  if (cleaned.kind === 'spliced') return cleaned.values
  if (Array.isArray(value)) return []
  if (isRecord(value)) return {}
  return undefined
}

/**
 * Wrap nodes in a schema.org `@graph` document. Nodes are pruned first, and
 * nodes that are (or hold) a nested `@graph` are spliced into the graph.
 */
export function graphLd(nodes: readonly unknown[]): GraphLdDocument {
  const list: readonly unknown[] = Array.isArray(nodes) ? nodes : [nodes]
  return {
    '@context': 'https://schema.org',
    '@graph': flattenCleaned(list),
  }
}

function prunedNode<T>(node: Record<string, unknown>): T {
  return prune(node) as T
}

const listItem = (item: BreadcrumbItemInput | CollectionPageItemInput, position: number): Record<string, unknown> => ({
  '@type': 'ListItem',
  position,
  name: item.name,
  item: item.url,
})

/** Build a BreadcrumbList node from ordered `{ name, url }` items. */
export function breadcrumbLd(items: readonly BreadcrumbItemInput[]): BreadcrumbList {
  const list: readonly BreadcrumbItemInput[] = Array.isArray(items)
    ? items
    : ((items as { items?: readonly BreadcrumbItemInput[] } | null)?.items ?? [])
  return prunedNode<BreadcrumbList>({
    '@type': 'BreadcrumbList',
    itemListElement: list.map((item, index) => listItem(item, index + 1)),
  })
}

/** Build a FAQPage node from `{ question, answer }` pairs. */
export function faqPageLd(qa: readonly FaqItemInput[]): FAQPage {
  const list: readonly FaqItemInput[] = Array.isArray(qa)
    ? qa
    : ((qa as { qa?: readonly FaqItemInput[] } | null)?.qa ?? (qa as { items?: readonly FaqItemInput[] } | null)?.items ?? [])
  return prunedNode<FAQPage>({
    '@type': 'FAQPage',
    mainEntity: list.map((item) => {
      const record = item as unknown as Record<string, unknown>
      return {
        '@type': 'Question',
        name: item.question ?? record.name,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer ?? record.text,
        },
      }
    }),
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
  node.mainEntity = {
    '@type': 'ItemList',
    itemListElement: (items ?? []).map((item, index) => listItem(item, index + 1)),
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

export interface JsonLdProps {
  data: unknown
}

/** Render JSON-LD data as a script element. A server component: no hooks, no client JS. */
export function JsonLd({ data }: JsonLdProps) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: content is JSON.stringify output with "<" escaped, so it cannot close the script element
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(data) }} />
}
