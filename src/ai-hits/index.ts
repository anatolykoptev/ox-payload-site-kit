import { createReporter, type ReportAiVisitsOptions } from './reporter.js'

export { type AiAgent, defaultAgents } from './agents.js'
export type { ReportAiVisitsOptions } from './reporter.js'

// On `globalThis`, so a development reload that evaluates the module again does not subscribe twice.
const STARTED = Symbol.for('ox-payload-site-kit.ai-hits')

/**
 * Reports requests by AI assistants and search crawlers to a collector. Call once from `instrumentation.ts`, in the
 * Node.js runtime. It never delays or breaks a response, and without an endpoint and a key it does nothing.
 */
export function reportAiVisits(options: ReportAiVisitsOptions): void {
  const state = globalThis as { [STARTED]?: boolean }
  if (state[STARTED]) return
  state[STARTED] = true
  createReporter(options)
}
