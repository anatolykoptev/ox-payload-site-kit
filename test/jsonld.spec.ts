import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { breadcrumbLd, collectionPageLd, faqPageLd, graphLd, jsonLdString, prune, webPageLd, websiteLd } from '../src/jsonld/index.js'
import { JsonLd } from '../src/jsonld/react.js'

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

  it('keeps a nested @graph wrapper in place while pruning its nodes', () => {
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
        {
          '@context': 'https://schema.org',
          '@graph': [{ '@type': 'BreadcrumbList', name: 'Crumbs' }],
        },
      ],
    })
  })

  it('removes a graph wrapper whose @graph prunes to empty', () => {
    expect(prune({ '@type': 'WebPage', subjectOf: { '@graph': [{ name: '' }, null] } })).toEqual({
      '@type': 'WebPage',
    })
  })

  it('splices a top-level graph wrapper into the graph instead of dropping it', () => {
    const result = graphLd([
      { '@type': 'WebPage', name: 'Home' },
      {
        '@graph': [
          { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/', description: '' },
          { '@type': 'Organization', name: 'Example Co' },
        ],
      },
      faqPageLd([]),
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Home' },
        { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' },
        { '@type': 'Organization', name: 'Example Co' },
      ],
    })
  })

  it('appends a node that carries its own @graph whole, keeping its properties', () => {
    const node = {
      '@type': 'WebPage',
      name: 'Home',
      '@graph': [{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }],
    }

    expect(graphLd([node])).toEqual({ '@context': 'https://schema.org', '@graph': [node] })
  })

  it('keeps a graph wrapper under subjectOf nested and pruned', () => {
    const result = graphLd([
      {
        '@type': 'WebPage',
        '@id': 'https://example.com/#page',
        name: 'Home',
        url: 'https://example.com/',
        subjectOf: {
          '@graph': [{ '@type': 'Article', '@id': 'https://example.com/#article', headline: 'Example article', description: '' }],
        },
      },
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/#page',
          name: 'Home',
          url: 'https://example.com/',
          subjectOf: {
            '@graph': [{ '@type': 'Article', '@id': 'https://example.com/#article', headline: 'Example article' }],
          },
        },
      ],
    })
  })

  it('keeps a graph wrapper inside a one-element subjectOf array nested and pruned', () => {
    const result = graphLd([
      {
        '@type': 'WebPage',
        '@id': 'https://example.com/#page',
        name: 'Home',
        url: 'https://example.com/',
        subjectOf: [
          {
            '@graph': [{ '@type': 'Article', headline: 'Inline article', description: '' }],
          },
        ],
      },
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/#page',
          name: 'Home',
          url: 'https://example.com/',
          subjectOf: [
            {
              '@graph': [{ '@type': 'Article', headline: 'Inline article' }],
            },
          ],
        },
      ],
    })
  })

  it('does not splice a wrapper whose @context differs from the enclosing context', () => {
    const result = graphLd([
      {
        '@type': 'WebPage',
        '@id': 'https://example.com/#page',
        name: 'Home',
        url: 'https://example.com/',
        subjectOf: {
          '@context': { ex: 'https://example.com/' },
          '@graph': [{ '@type': 'ex:SpecialPage', name: 'Special', description: '' }],
        },
      },
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/#page',
          name: 'Home',
          url: 'https://example.com/',
          subjectOf: {
            '@context': { ex: 'https://example.com/' },
            '@graph': [{ '@type': 'ex:SpecialPage', name: 'Special' }],
          },
        },
      ],
    })
  })

  it('keeps a differing-context wrapper nested when it appears directly in a graph', () => {
    const result = graphLd([
      {
        '@context': { ex: 'https://example.com/' },
        '@graph': [{ '@type': 'ex:SpecialPage', name: 'Special' }],
      },
      { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' },
    ])

    expect(result).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@context': { ex: 'https://example.com/' },
          '@graph': [{ '@type': 'ex:SpecialPage', name: 'Special' }],
        },
        { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' },
      ],
    })
  })

  it('leaves a nested graph wrapper in place regardless of its @context', () => {
    const result = prune({
      '@context': { ex: 'https://example.com/', vocab: 'Example vocab' },
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/#page',
          name: 'Home',
          subjectOf: {
            '@context': { vocab: 'Example vocab', ex: 'https://example.com/' },
            '@graph': [{ '@type': 'ex:SpecialPage', '@id': 'https://example.com/#special', name: 'Special' }],
          },
        },
      ],
    })

    expect(result).toEqual({
      '@context': { ex: 'https://example.com/', vocab: 'Example vocab' },
      '@graph': [
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/#page',
          name: 'Home',
          subjectOf: {
            '@context': { vocab: 'Example vocab', ex: 'https://example.com/' },
            '@graph': [{ '@type': 'ex:SpecialPage', '@id': 'https://example.com/#special', name: 'Special' }],
          },
        },
      ],
    })
  })
})

describe('graphLd', () => {
  it('flattens a list of nodes passed in a graph position', () => {
    expect(graphLd([[{ '@type': 'Article', headline: 'A' }], { '@type': 'WebSite', name: 'Example Co' }])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Article', headline: 'A' },
        { '@type': 'WebSite', name: 'Example Co' },
      ],
    })
  })

  it('keeps a root container that prunes to nothing as JSON', () => {
    expect(prune({ name: '' })).toEqual({})
    expect(prune([null])).toEqual([])
    expect(jsonLdString(prune({ name: '' }))).toBe('{}')
  })

  it('wraps pruned nodes in a context and graph', () => {
    expect(graphLd([{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/', description: '' }])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }],
    })
  })

  it('skips null nodes', () => {
    expect(graphLd([null, { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }, faqPageLd([])])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }],
    })
  })

  it('skips a leading null before a node', () => {
    const node = { '@type': 'WebSite', name: 'Example Co', url: 'https://example.com/' }

    expect(graphLd([null, node])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [node],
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

  it('drops breadcrumb entries with an empty name or url before numbering positions', () => {
    expect(
      breadcrumbLd([
        { name: 'Home', url: 'https://example.com/' },
        { name: '', url: 'https://example.com/empty-name' },
        { name: 'Empty url', url: '' },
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

  it('returns null for a breadcrumb list with fewer than two usable entries', () => {
    expect(breadcrumbLd([])).toBeNull()
    expect(breadcrumbLd([{ name: 'Home', url: 'https://example.com/' }])).toBeNull()
    expect(
      breadcrumbLd([
        { name: 'Home', url: 'https://example.com/' },
        { name: '', url: 'https://example.com/about' },
      ]),
    ).toBeNull()
  })

  it('drops FAQ pairs with an empty question or answer', () => {
    expect(
      faqPageLd([
        { question: '', answer: 'No question.' },
        { question: 'No answer?', answer: '' },
        { question: 'Do you ship?', answer: 'Yes, worldwide.' },
      ]),
    ).toEqual({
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

  it('returns null for a FAQ page with no usable pairs', () => {
    expect(faqPageLd([])).toBeNull()
    expect(faqPageLd([{ question: '', answer: '' }])).toBeNull()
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

  it('returns a plain web page object with a nested graph wrapper under subjectOf', () => {
    const page = webPageLd({
      name: 'Home',
      url: 'https://example.com/',
      subjectOf: { '@graph': [{ '@id': 'https://example.com/#a', '@type': 'Article' }] },
    })

    expect(Array.isArray(page)).toBe(false)
    expect(page.name).toBe('Home')
    expect(page).toEqual({
      '@type': 'WebPage',
      name: 'Home',
      url: 'https://example.com/',
      subjectOf: { '@graph': [{ '@type': 'Article', '@id': 'https://example.com/#a' }] },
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
          { '@type': 'ListItem', position: 1, name: 'First', item: { '@id': 'https://example.com/examples/first' } },
          { '@type': 'ListItem', position: 2, name: 'Second', item: { '@id': 'https://example.com/examples/second' } },
        ],
      },
    })
  })

  it('omits mainEntity from a collection page with no entries', () => {
    expect(collectionPageLd({ name: 'Examples', url: 'https://example.com/examples', items: [] })).toEqual({
      '@type': 'CollectionPage',
      name: 'Examples',
      url: 'https://example.com/examples',
    })
    expect(collectionPageLd({ name: 'Examples', url: 'https://example.com/examples' })).toEqual({
      '@type': 'CollectionPage',
      name: 'Examples',
      url: 'https://example.com/examples',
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

  it('keeps the ./jsonld entry free of react imports', () => {
    const source = readFileSync(new URL('../src/jsonld/index.ts', import.meta.url), 'utf8')

    expect(source).not.toMatch(/\breact\b/)
    expect(source).not.toContain('jsx-runtime')
  })

  it('JsonLd renders a ld+json script element with escaped content', () => {
    const html = renderToStaticMarkup(JsonLd({ data: { '@type': 'WebSite', name: 'Example <Co>' } }))

    expect(html).toBe('<script type="application/ld+json">{"@type":"WebSite","name":"Example \\u003cCo>"}</script>')
  })
})
