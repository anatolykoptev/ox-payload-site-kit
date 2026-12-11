import { describe, expect, it } from 'vitest'
import { renderLlmsTxt } from '../src/llms/index.js'

describe('renderLlmsTxt', () => {
  it('renders the ported document shape: title, summary, sections and items', () => {
    const rendered = renderLlmsTxt({
      title: 'Example Co',
      summary: 'Example Co builds example products for example.com.',
      sections: [
        {
          heading: 'Pages',
          items: [
            { label: 'Home', url: 'https://example.com/', note: 'The front page' },
            { label: 'About', url: 'https://example.com/about' },
          ],
        },
        { heading: 'Empty', items: [] },
      ],
    })

    expect(rendered).toBe(
      [
        '# Example Co',
        '',
        '> Example Co builds example products for example.com.',
        '',
        '## Pages',
        '- [Home](https://example.com/): The front page',
        '- [About](https://example.com/about)',
        '',
      ].join('\n'),
    )
  })

  it('renders a facts section as "- label: value" lines', () => {
    const rendered = renderLlmsTxt({
      title: 'Example Co',
      summary: 'A short summary.',
      facts: [
        { label: 'Founded', value: '2020' },
        { label: 'Web', value: 'example.com' },
      ],
      sections: [{ heading: 'Pages', items: [{ label: 'Home', url: 'https://example.com/' }] }],
    })

    expect(rendered).toContain('## Facts\n- Founded: 2020\n- Web: example.com\n')
  })

  it('escapes a closing bracket in a label so it survives in the output', () => {
    const rendered = renderLlmsTxt({
      title: 'Example Co',
      sections: [
        {
          heading: 'Pages',
          items: [
            { label: 'Results ] overview', url: 'https://example.com/results', note: 'first\nsecond\r\nthird ' },
            { label: 'Path \\ [draft]', url: 'https://example.com/a)b c' },
          ],
        },
      ],
    })

    expect(rendered).toContain('- [Results \\] overview](https://example.com/results): first second third')
    expect(rendered).toContain('- [Path \\\\ \\[draft\\]](https://example.com/a%29b%20c)')
  })

  it('percent-encodes parentheses and whitespace in link destinations', () => {
    const rendered = renderLlmsTxt({
      title: 'Example Co',
      sections: [{ heading: 'Pages', items: [{ label: 'Guide', url: 'https://example.com/guide a(b)' }] }],
    })

    expect(rendered).toContain('- [Guide](https://example.com/guide%20a%28b%29)')
  })

  it('omits the summary blockquote and facts heading when they are absent or empty', () => {
    const rendered = renderLlmsTxt({ title: 'Example Co', sections: [], facts: [] })

    expect(rendered).toBe('# Example Co\n')
  })
})
