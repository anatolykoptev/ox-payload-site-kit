/**
 * Render an `llms.txt` document.
 *
 * The document shape (H1 title, `> summary` blockquote, `## Section` headings with
 * `- [label](url): note` lines, empty sections skipped, single trailing newline) is
 * ported from the MIT-licensed `payload-plugin-llms-txt` package (see NOTICE and
 * docs/t2-prior-art.md). This module is a pure function: it takes already-resolved
 * titles, URLs and notes instead of fetching Payload documents.
 */

export interface LlmsTxtFact {
  label: string
  value: string
}

export interface LlmsTxtItem {
  label: string
  url: string
  note?: string
}

export interface LlmsTxtSection {
  heading: string
  items: readonly LlmsTxtItem[]
}

export interface RenderLlmsTxtInput {
  title: string
  summary?: string
  sections: readonly LlmsTxtSection[]
  facts?: readonly LlmsTxtFact[]
}

/** Alias matching the option-object naming used by the ported plugin. */
export type LlmsTxtOptions = RenderLlmsTxtInput

const collapseNewlines = (value: string): string => value.replace(/[\r\n]+/g, ' ')

const escapeLabel = (label: string): string => label.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]')

const encodeUrl = (url: string): string =>
  url.replace(/[\s()]/g, (char) => (char === '(' ? '%28' : char === ')' ? '%29' : encodeURIComponent(char)))

/**
 * Render `title`, an optional `> summary`, an optional `## Facts` section, and each
 * non-empty section as an `llms.txt` document ending with a single newline.
 */
export function renderLlmsTxt({ title, summary, sections, facts }: RenderLlmsTxtInput): string {
  const lines: string[] = [`# ${collapseNewlines(title).trim()}`, '']

  const intro = summary ? collapseNewlines(summary).trim() : ''
  if (intro) lines.push(`> ${intro}`, '')

  if (facts && facts.length > 0) {
    lines.push('## Facts')
    for (const fact of facts) {
      lines.push(`- ${collapseNewlines(fact.label).trim()}: ${collapseNewlines(fact.value).trim()}`)
    }
    lines.push('')
  }

  for (const section of sections) {
    if (!section.items || section.items.length === 0) continue
    lines.push(`## ${collapseNewlines(section.heading).trim()}`)
    for (const item of section.items) {
      const link = `- [${escapeLabel(collapseNewlines(item.label))}](${encodeUrl(item.url)})`
      const note = item.note ? collapseNewlines(item.note).trim() : ''
      lines.push(note ? `${link}: ${note}` : link)
    }
    lines.push('')
  }

  return `${lines.join('\n').trim()}\n`
}
