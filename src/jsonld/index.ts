/**
 * JSON-LD helpers: pruning of empty values, `@graph` assembly, small builders
 * for the pages a site publishes, and safe serialisation.
 *
 * Node shapes follow schema-dts (Apache-2.0, already a dependency of this
 * package). See docs/t2-prior-art.md for the npm helpers that were checked and
 * why the prune/splice behaviour is implemented here.
 *
 * A nested `@graph` wrapper whose `@context` is absent or deep-equal to the
 * enclosing context (the top-level context is `https://schema.org`) is
 * spliced into the enclosing graph; a wrapper with a differing `@context` is
 * kept as a nested object, pruned and with its `@context`. When a wrapper is
 * the value of an ordinary property, its nodes are carried up through object
 * recursion to the enclosing graph: nodes with an `@id` move there and the
 * property keeps an `{ '@id': ... }` reference, while nodes without an `@id`
 * stay inline in the property.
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

type CleanResult =
  | { kind: 'empty'; lifted: unknown[] }
  | { kind: 'value'; value: unknown; lifted: unknown[] }
  | { kind: 'spliced'; values: unknown[]; lifted: unknown[] }

const SCHEMA_CONTEXT = 'https://schema.org'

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

const nodeIdOf = (value: unknown): string | undefined => {
  if (!isRecord(value)) return undefined
  const id: unknown = value['@id']
  return typeof id === 'string' && id !== '' ? id : undefined
}

/** Clean a `@graph` array: spliced and lifted nodes are appended to this graph. */
const cleanGraphArray = (values: readonly unknown[], enclosingContext: unknown): unknown[] => {
  const out: unknown[] = []
  for (const value of values) {
    const cleaned = cleanValue(value, enclosingContext)
    if (cleaned.kind === 'value') {
      if (Array.isArray(cleaned.value)) out.push(...cleaned.value)
      else out.push(cleaned.value)
    } else if (cleaned.kind === 'spliced') {
      out.push(...cleaned.values)
    }
    out.push(...cleaned.lifted)
  }
  return out
}

/** Clean an ordinary array: spliced nodes flatten into the array, lifted nodes bubble up. */
const cleanArrayValues = (values: readonly unknown[], enclosingContext: unknown): { values: unknown[]; lifted: unknown[] } => {
  const out: unknown[] = []
  const lifted: unknown[] = []
  for (const value of values) {
    const cleaned = cleanValue(value, enclosingContext)
    lifted.push(...cleaned.lifted)
    if (cleaned.kind === 'value') out.push(cleaned.value)
    else if (cleaned.kind === 'spliced') out.push(...cleaned.values)
  }
  return { values: out, lifted }
}

const cleanValue = (value: unknown, enclosingContext: unknown = SCHEMA_CONTEXT): CleanResult => {
  if (value === null || value === undefined || value === '') return { kind: 'empty', lifted: [] }

  if (Array.isArray(value)) {
    const { values, lifted } = cleanArrayValues(value, enclosingContext)
    return values.length > 0 ? { kind: 'value', value: values, lifted } : { kind: 'empty', lifted }
  }

  if (!isRecord(value)) return { kind: 'value', value, lifted: [] }

  const hasGraph = Array.isArray(value['@graph'])
  const hasContext = '@context' in value && value['@context'] !== null && value['@context'] !== undefined && value['@context'] !== ''
  const ownContext: unknown = hasContext ? value['@context'] : undefined
  const childContext: unknown = hasContext ? ownContext : enclosingContext
  const contextDiffers = hasGraph && hasContext && !isDeepEqual(ownContext, enclosingContext)
  const graphValues: unknown[] | null = hasGraph ? cleanGraphArray(value['@graph'] as unknown[], childContext) : null

  const rest: Record<string, unknown> = {}
  const lifted: unknown[] = []

  for (const [key, entry] of Object.entries(value)) {
    if (key === '@graph' && hasGraph) continue
    const cleaned = cleanValue(entry, childContext)
    if (cleaned.kind === 'value') {
      rest[key] = cleaned.value
      lifted.push(...cleaned.lifted)
    } else if (cleaned.kind === 'spliced') {
      if (key === '@context') {
        rest[key] = cleaned.values
        lifted.push(...cleaned.lifted)
        continue
      }
      // An ordinary property holding a spliced wrapper: nodes with an `@id`
      // move to the enclosing graph and leave a reference behind; the rest
      // stay inline in the property.
      const propertyValues: unknown[] = []
      for (const node of cleaned.values) {
        const id = nodeIdOf(node)
        if (id !== undefined) {
          lifted.push(node)
          propertyValues.push({ '@id': id })
        } else {
          propertyValues.push(node)
        }
      }
      lifted.push(...cleaned.lifted)
      if (propertyValues.length === 1) rest[key] = propertyValues[0]
      else if (propertyValues.length > 1) rest[key] = propertyValues
    } else {
      lifted.push(...cleaned.lifted)
    }
  }

  if (graphValues === null) {
    return Object.keys(rest).length > 0 ? { kind: 'value', value: rest, lifted } : { kind: 'empty', lifted }
  }

  if (contextDiffers) {
    const nested: Record<string, unknown> = { ...rest }
    if (graphValues.length > 0) nested['@graph'] = graphValues
    return Object.keys(nested).length > 0 ? { kind: 'value', value: nested, lifted } : { kind: 'empty', lifted }
  }

  const isGraphEnvelope = Object.keys(rest).every((key) => key === '@context')
  if (isGraphEnvelope) {
    return graphValues.length > 0 || lifted.length > 0 ? { kind: 'spliced', values: graphValues, lifted } : { kind: 'empty', lifted }
  }

  const values = [...(Object.keys(rest).length > 0 ? [rest] : []), ...graphValues]
  return values.length > 0 ? { kind: 'spliced', values, lifted } : { kind: 'empty', lifted }
}

/**
 * Remove null, undefined, '' and empty arrays/objects recursively (keeping
 * meaningful falsy values such as 0 and false). A nested `@graph` array is not
 * dropped: its nodes are spliced into the enclosing graph — the `@graph` of an
 * enclosing graph document or array — instead of staying nested, unless the
 * wrapper's `@context` differs from the enclosing context.
 */
export function prune(value: unknown): unknown {
  if (isRecord(value) && Array.isArray(value['@graph']) && Object.keys(value).every((key) => key === '@context' || key === '@graph')) {
    const hasContext = '@context' in value && value['@context'] !== null && value['@context'] !== undefined && value['@context'] !== ''
    const graphValues = cleanGraphArray(value['@graph'] as unknown[], hasContext ? value['@context'] : SCHEMA_CONTEXT)
    const out: Record<string, unknown> = {}
    if (hasContext) {
      const cleanedContext = cleanValue(value['@context'], SCHEMA_CONTEXT)
      if (cleanedContext.kind === 'value') out['@context'] = cleanedContext.value
      else if (cleanedContext.kind === 'spliced') out['@context'] = cleanedContext.values
    }
    if (graphValues.length > 0) out['@graph'] = graphValues
    return out
  }

  const cleaned = cleanValue(value, SCHEMA_CONTEXT)
  if (cleaned.kind === 'value') return cleaned.lifted.length > 0 ? [cleaned.value, ...cleaned.lifted] : cleaned.value
  if (cleaned.kind === 'spliced') return [...cleaned.values, ...cleaned.lifted]
  if (cleaned.lifted.length > 0) return cleaned.lifted
  if (Array.isArray(value)) return []
  if (isRecord(value)) return {}
  return undefined
}

/**
 * Wrap nodes in a schema.org `@graph` document. Nodes are pruned first, and
 * nodes that are (or hold) a nested `@graph` are spliced into the graph.
 * Null nodes are skipped.
 */
export function graphLd(nodes: readonly unknown[]): GraphLdDocument {
  const list: readonly unknown[] = Array.isArray(nodes) ? nodes : [nodes]
  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': cleanGraphArray(list, SCHEMA_CONTEXT),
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
