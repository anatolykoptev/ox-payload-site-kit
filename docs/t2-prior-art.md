# Prior art adopted, ported or written for the core modules

Checked on npm on 2026-12-11 (`pnpm view`, npm search, and the published tarballs).
Per the owner rule, a ready MIT/Apache/BSD solution is used or ported; only what it
lacks is written here. Short version per module:

| Module      | Decision | Why, in one line                                                                                     |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `llms`      | Ported   | `payload-plugin-llms-txt` has the right document shape but is a Payload plugin, not a pure renderer. |
| `jsonld`    | Written  | No checked helper prunes empty values _and_ assembles top-level `@graph` wrappers behind this API.   |
| `hours`     | Written  | `opening_hours` is LGPL and speaks OpenStreetMap syntax, not published am/pm text.                   |
| `contracts` | Written  | Site-specific string constants; there is nothing to adopt.                                           |

## `src/llms` — ported from `payload-plugin-llms-txt` 0.2.0 (MIT)

- Source: the npm tarball (`pnpm view payload-plugin-llms-txt dist.tarball`, version 0.2.0,
  MIT, Copyright (c) 2026 Logan Kuzyk; licence notice added to `NOTICE`).
- Ported: `renderLlmsTxt` keeps `generateLlmsTxt`'s markdown structure — `# title` H1, an
  optional `> summary` blockquote, `## Section` headings, `- [label](url): note` lines
  (note omitted when absent), sections with no items skipped, and a single trailing newline.
- Not adopted as a dependency: the package is a Payload plugin (settings global, endpoints,
  route handlers, collection fetching). This module needs a pure
  `renderLlmsTxt({ title, summary, sections, facts? })` with no Payload import, so the
  rendering lines were ported and the fetching/plugin shell left behind.
- Written on top of the port: the `facts` section (`## Facts`, `- label: value` lines),
  label escaping (`\`, `[`, `]` backslash-escaped), note newline collapsing, and
  percent-encoding of `)` and whitespace in URLs.

## `src/jsonld` — written (types from `schema-dts`, Apache-2.0)

Checked npm for a maintained helper that already prunes empty JSON-LD values and builds an
`@graph`; none of the candidates provides the required `prune` + `graphLd` behaviour behind
the specified API, so `prune`, `graphLd`, the builders, `jsonLdString` and `JsonLd` are
written here. Node types come from `schema-dts` 2.1.0, already a dependency.

- `@jdevalk/seo-graph-core` 0.7.0 (MIT): closest on `@graph` assembly — `assembleGraph`
  wraps pieces in `{ '@context', '@graph' }` (the same envelope `graphLd` returns). But its
  builders require an `@id` factory (`makeIds`) and input-shaped arguments
  (`buildWebSite(input, ids)`, `buildBreadcrumbList({ url, items })`), it has no FAQPage or
  CollectionPage builder, and it offers no generic prune of null/`''`/empty values, no
  `<`-escaping serialiser and no React component. Adopting it would not cover the API.
- `@unhead/schema-org` 3.5.5 (MIT): builds resolvable schema.org graphs, but is coupled to
  the `unhead` runtime (dependency `unhead` 3.5.5, framework peers) and its resolver/`@id`
  model. Far heavier than this module's four builders and wrong shape for a dependency-free
  prune helper.
- `@power-seo/schema` 1.0.19 (MIT): has `breadcrumbList`/`faqPage`/`webSite` builders and a
  `schemaGraph` wrapper, but its internal `clean` only drops `undefined` (null, `''` and empty
  containers survive, and are nested below a per-node `@context`), `schemaGraph` splices
  nothing, there is no WebPage or CollectionPage builder, and its `toJsonLdString` escapes
  only U+2028/U+2029, not `<`. The builder shapes it uses (ListItem `position`/`name`/`item`,
  FAQ `mainEntity` Question/Answer) agree with the ones implemented here.
- Written: `prune(value)` (drops null/undefined/`''`/empty containers recursively, keeps `0`
  and `false`, leaves graph wrappers where they are), `graphLd(nodes)` (splices top-level
  wrappers whose context is absent or `https://schema.org`, keeps a differing-context wrapper
  whole), `breadcrumbLd`, `faqPageLd`, `webPageLd`, `websiteLd`, `collectionPageLd`,
  `jsonLdString` (`<` escaped as a unicode escape) and the `JsonLd` server component
  (React is an optional peer).

## `src/hours` — written

- Checked `opening_hours` 3.16.0 first: it is the maintained parser for the OpenStreetMap
  `opening_hours` tag. Rejected because (a) it is LGPL-3.0-only, outside the MIT/Apache/BSD
  licences the owner rule allows adopting or porting, (b) its syntax is OSM
  (`Mo-Fr 08:00-20:00`), not the published text this module must read ("8 am – 8 pm",
  "noon - 6pm"), so the am/pm and never-guess-`"9–5"` cases would still be unwritten, and
  (c) it pulls in `i18next` and `suncalc` for sunrise/sunset rules this module does not need.
- Written: `parseHoursRange` (strict am/pm or noon/midnight on both sides; ambiguous text
  such as "9–5" returns null), `parseDays` ("Mon–Fri", "Mon-Sat", "Daily", "Sat, Sun" to
  schema.org DayOfWeek names) and `displayHours` (dashes normalised to a spaced en dash).

## `src/contracts` — written

- No prior art to adopt: the cookie name, cover/event attributes and analytics event names
  are this package's own contracts with later client modules, so they are written as
  constants here.
