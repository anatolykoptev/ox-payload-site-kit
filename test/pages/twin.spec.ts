import type { ResolvingMetadata } from 'next'
import { expect, expectTypeOf, it, vi } from 'vitest'

import { twinOf } from '../../src/pages/twin.js'

const params = Promise.resolve({ slug: 'a' })
const searchParams = Promise.resolve({ q: 'asked' })
const props = { params, searchParams }
const above = Promise.resolve({}) as any

// Mutation: hand the page the props as they came -> RED.
it('tells the page that nothing, or one fixed query, was asked of it', async () => {
  const page = { default: vi.fn(async (_: any) => null), generateMetadata: vi.fn(async (_: any) => ({ title: 't' })) }
  for (const query of [undefined, { view: 'all' }]) {
    const twin = twinOf(page, query)
    await twin.Page(props)
    expect(await twin.generateMetadata(props, above)).toEqual({ title: 't' })
    for (const call of [page.default.mock.lastCall, page.generateMetadata.mock.lastCall]) {
      expect(call?.[0].params).toBe(params)
      expect(await call?.[0].searchParams).toEqual(query ?? {})
    }
  }
})

// Mutation: call the page's generateMetadata with the props alone -> RED.
it('hands the page what Next resolved above it', async () => {
  const twin = twinOf({ default: () => null, generateMetadata: async (_: any, parent?: any) => ({ openGraph: (await parent).openGraph }) })
  const parent = Promise.resolve({ openGraph: { siteName: 'above' } }) as any
  expect(await twin.generateMetadata(props, parent)).toEqual({ openGraph: { siteName: 'above' } })
})

it('keeps the metadata a page declares without a function', async () => {
  expect(await twinOf({ default: () => null, metadata: { title: 'fixed' } }).generateMetadata(props, above)).toEqual({ title: 'fixed' })
})

// `next build` refuses a route whose second argument may be left out. Mutation: make `parent` optional -> the type check fails.
it('asks for what Next resolved above the page', () => {
  expectTypeOf(twinOf({ default: () => null }).generateMetadata)
    .parameter(1)
    .toEqualTypeOf<ResolvingMetadata>()
})
