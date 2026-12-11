import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  breadcrumbLd,
  collectionPageLd,
  faqPageLd,
  graphLd,
  JsonLd,
  jsonLdString,
  prune,
  webPageLd,
  websiteLd,
} from '../src/jsonld/index.js'

describe('prune', () => {
  it('removes null, undefined, empty strings and empty arrays/objects recursively', () => {
    expect(
      prune({
        keep: 'value',
        zero: 0,
        off: false,
        missing: null,
        absent: undefined,
        blank: '',
        emptyList: [],
        emptyObject: {},
        nested: { gone: '', list: [null, '', { alsoGone: [] }], kept: ['yes'] },
      }),
    ).toEqual({ keep: 'value', zero: 0, off: false, nested: { kept: ['yes'] } })
  })

  it('splices a nested @graph into the parent graph instead of dropping it', () => {
    const graph = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Home', url: 'https://example.com/' },
        {
          '@context': 'https://schema.org',
          '@graph': [{ '@type': 'BreadcrumbList', name: 'Crumbs', description: '' }],
        },
      ],
    }

    expect(prune(graph)).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Home', url: 'https://example.com/' },
        { '@type': 'BreadcrumbList', name: 'Crumbs' },
      ],
    })
  })

  it('splices nodes from a graph-bearing node in an array', () => {
    const result = graphLd([
      {
        '@type': 'WebPage',
        name: 'Home',
        '@graph': [{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }],
      },
      { '@type': 'FAQPage', mainEntity: [] },
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Home' },
        { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' },
        { '@type': 'FAQPage' },
      ],
    })
  })
})

describe('graphLd', () => {
  it('wraps pruned nodes in a context and graph', () => {
    expect(graphLd([{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/', description: '' }])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }],
    })
  })
})

describe('builders', () => {
  it('builds a breadcrumb list with 1-based positions', () => {
    expect(
      breadcrumbLd([
        { name: 'Home', url: 'https://example.com/' },
        { name: 'About', url: 'https://example.com/about' },
      ]),
    ).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com/' },
        { '@type': 'ListItem', position: 2, name: 'About', item: 'https://example.com/about' },
      ],
    })
  })

  it('builds a FAQ page with question and answer nodes', () => {
    expect(faqPageLd([{ question: 'Do you ship?', answer: 'Yes, worldwide.' }])).toEqual({
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Do you ship?',
          acceptedAnswer: { '@type': 'Answer', text: 'Yes, worldwide.' },
        },
      ],
    })
  })

  it('builds web page and website nodes, pruning empty fields', () => {
    expect(webPageLd({ name: 'Home', url: 'https://example.com/', description: '' })).toEqual({
      '@type': 'WebPage',
      name: 'Home',
      url: 'https://example.com/',
    })
    expect(websiteLd({ name: 'Example Co', url: 'https://example.com/' })).toEqual({
      '@type': 'WebSite',
      name: 'Example Co',
      url: 'https://example.com/',
    })
    expect(websiteLd('Example Co', 'https://example.com/')).toEqual({
      '@type': 'WebSite',
      name: 'Example Co',
      url: 'https://example.com/',
    })
  })

  it('builds a collection page with an item list', () => {
    expect(
      collectionPageLd({
        name: 'Examples',
        url: 'https://example.com/examples',
        items: [
          { name: 'First', url: 'https://example.com/examples/first' },
          { name: 'Second', url: 'https://example.com/examples/second' },
        ],
      }),
    ).toEqual({
      '@type': 'CollectionPage',
      name: 'Examples',
      url: 'https://example.com/examples',
      mainEntity: {
        '@type': 'ItemList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'First', item: 'https://example.com/examples/first' },
          { '@type': 'ListItem', position: 2, name: 'Second', item: 'https://example.com/examples/second' },
        ],
      },
    })
  })
})

describe('jsonLdString and JsonLd', () => {
  it('escapes < as a unicode escape so markup cannot break out', () => {
    const serialised = jsonLdString({ text: '</script><b>bold</b>' })

    expect(serialised).toContain('\\u003c/script>')
    expect(serialised).not.toContain('<')
    expect(JSON.parse(serialised.replaceAll('\\u003c', '<'))).toEqual({ text: '</script><b>bold</b>' })
  })

  it('escapes < in the string form asserted directly', () => {
    expect(jsonLdString({ a: '<' })).toBe('{"a":"\\u003c"}')
  })

  it('JsonLd renders a ld+json script element with escaped content', () => {
    const html = renderToStaticMarkup(JsonLd({ data: { '@type': 'WebSite', name: 'Example <Co>' } }))

    expect(html).toBe('<script type="application/ld+json">{"@type":"WebSite","name":"Example \\u003cCo>"}</script>')
  })
})
