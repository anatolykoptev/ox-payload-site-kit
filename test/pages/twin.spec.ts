import { expect, it, vi } from 'vitest'

import { twinOf } from '../../src/pages/twin.js'

const params = Promise.resolve({ slug: 'a' })
const searchParams = Promise.resolve({ q: 'asked' })
const props = { params, searchParams }

// Mutation: hand the page the props as they came -> RED.
it('tells the page that nothing, or one fixed query, was asked of it', async () => {
  const page = { default: vi.fn(async (_: any) => null), generateMetadata: vi.fn(async (_: any) => ({ title: 't' })) }
  for (const query of [undefined, { view: 'all' }]) {
    const twin = twinOf(page, query)
    await twin.Page(props)
    expect(await twin.generateMetadata(props)).toEqual({ title: 't' })
    for (const call of [page.default.mock.lastCall, page.generateMetadata.mock.lastCall]) {
      expect(call?.[0].params).toBe(params)
      expect(await call?.[0].searchParams).toEqual(query ?? {})
    }
  }
})

it('keeps the metadata a page declares without a function', async () => {
  expect(await twinOf({ default: () => null, metadata: { title: 'fixed' } }).generateMetadata(props)).toEqual({ title: 'fixed' })
})
