import type { Metadata, ResolvingMetadata } from 'next'
import type { ReactNode } from 'react'

export type TwinnedPage = {
  default: (props: any) => Promise<ReactNode> | ReactNode
  generateMetadata?: (props: any, parent?: any) => Metadata | Promise<Metadata>
  metadata?: Metadata
}

/**
 * The stored twin of a page: the page itself, told that nothing (or one fixed `query`) was asked of it. `force-static` empties
 * `searchParams` too, but only once Next has read the route's config, and it starts on the metadata before that: a page that reads them
 * there would fail as «dynamic».
 *
 * One route file per page: a route sends its reader the styles and the scripts of every page it imports.
 */
export function twinOf(page: TwinnedPage, query: Record<string, string> = {}) {
  const plain = ({ params }: { params: Promise<any> }) => ({ params, searchParams: Promise.resolve(query) })
  return {
    generateMetadata: async (props: { params: Promise<any> }, parent?: ResolvingMetadata): Promise<Metadata> =>
      (await page.generateMetadata?.(plain(props), parent)) ?? page.metadata ?? {},
    Page: async (props: { params: Promise<any> }): Promise<ReactNode> => page.default(plain(props)),
  }
}
