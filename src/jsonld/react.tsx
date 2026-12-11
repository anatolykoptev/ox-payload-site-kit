/**
 * The `JsonLd` component, kept apart from the framework-free `./jsonld`
 * entry so importing the helpers never pulls in a UI runtime.
 */

import { jsonLdString } from './index.js'

export interface JsonLdProps {
  data: unknown
}

/** Render JSON-LD data as a script element. A server component: no hooks, no client JS. */
export function JsonLd({ data }: JsonLdProps) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: content is JSON.stringify output with "<" escaped, so it cannot close the script element
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(data) }} />
}
