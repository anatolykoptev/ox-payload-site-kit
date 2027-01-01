# ox-payload-site-kit

Shared TypeScript modules for Payload CMS 3 sites built on Next.js: small utilities now, with consent, analytics,
structured-data and operations helpers planned as independently imported subpaths.

The package is ESM-only. It is pre-1.0: minor releases can contain breaking changes, and the committed api-extractor
reports in `etc/` make every public-surface change visible.

## Implemented subpaths

| Import                              | Status                                          |
| ----------------------------------- | ----------------------------------------------- |
| `ox-payload-site-kit/util`          | `orNull` and `nonBlank`                         |
| `ox-payload-site-kit/llms`          | `renderLlmsTxt`                                 |
| `ox-payload-site-kit/jsonld`        | `prune`, `graphLd`, builders, `jsonLdString`    |
| `ox-payload-site-kit/jsonld/react`  | `JsonLd` component                              |
| `ox-payload-site-kit/hours`         | `parseHoursRange`, `parseDays`, `displayHours`  |
| `ox-payload-site-kit/contracts`     | Cookie, attribute and analytics-event constants |
| `ox-payload-site-kit/pages`         | Cached reads, page lifetime and stored twins    |
| `ox-payload-site-kit/pages/proxy`   | `storedPage`, the rewrite to a stored page      |
| `ox-payload-site-kit/pages/config`  | `withStoredPages`                               |
| `ox-payload-site-kit/pages/handler` | Next's cache handler                            |
| `ox-payload-site-kit/ai-hits`       | `reportAiVisits`                                |

A page is rendered once for every visitor and again when an editor changes it: see [stored pages](docs/stored-pages.md).

AI assistants and search crawlers that read the site can be reported to a collector: see [AI visits](docs/ai-hits.md).

JSON-LD graph wrappers are spliced only at `graphLd`'s top level; a wrapper nested under a property stays nested.

## Planned subpaths

These are part of the package shape, but are not exported until their implementations land:

- `ox-payload-site-kit/consent` — cookie notice and consent controls
- `ox-payload-site-kit/analytics` — analytics loader and event helpers
- `ox-payload-site-kit/callbar` — call-bar visibility and rendering
- `ox-payload-site-kit/reviews` — review redirect and badge helpers
- `ox-payload-site-kit/fields` — Payload field factories
- `ox-payload-site-kit/ops/healthz` — health route factory
- `ox-payload-site-kit/ops/jobs` — Payload job-runner helpers
- `ox-payload-site-kit/styles.css` — optional neutral skin

## Styling and theming

Client components will render stable `oxk-*` classes and accept `className` overrides. A site can either import the
optional kit stylesheet or style those classes entirely itself.

The kit stylesheet will expose neutral `--oxk-*` custom properties rather than site-specific colours or fonts. A site
themes the components by setting variables such as `--oxk-callbar-bg`, `--oxk-callbar-h`, `--oxk-notice-bg`,
`--oxk-notice-fg`, `--oxk-radius` and `--oxk-z` in its own theme.

## Installation

```sh
npm install ox-payload-site-kit
```

## Releases

Releases are automated with release-please and npm trusted publishing. Merging the release pull request tags the
release, and `release.yml` publishes it to npm through GitHub Actions OIDC with provenance. No npm token is stored
anywhere.

## Security

See [SECURITY.md](SECURITY.md).
