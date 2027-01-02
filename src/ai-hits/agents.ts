/** An AI assistant or crawler, recognised by substrings of its declared user agent. */
export interface AiAgent {
  readonly id: string
  /** Matched case-insensitively anywhere in the `User-Agent` header. */
  readonly userAgentTokens: readonly string[]
}

const agent = (id: string, ...userAgentTokens: string[]): AiAgent => ({ id, userAgentTokens })

/** The bundled list of AI assistants and search crawlers. */
export const defaultAgents: readonly AiAgent[] = [
  agent('oai-searchbot', 'OAI-SearchBot'),
  agent('chatgpt-user', 'ChatGPT-User'),
  agent('gptbot', 'GPTBot'),
  agent('perplexitybot', 'PerplexityBot'),
  agent('perplexity-user', 'Perplexity-User'),
  agent('claudebot', 'ClaudeBot'),
  agent('claude-user', 'Claude-User'),
  agent('claude-searchbot', 'Claude-SearchBot'),
  agent('googlebot', 'Googlebot'),
  agent('bingbot', 'bingbot'),
  agent('meta-externalagent', 'meta-externalagent'),
  agent('meta-webindexer', 'meta-webindexer'),
  agent('meta-externalfetcher', 'meta-externalfetcher'),
  agent('exasearchbot', 'ExaSearchBot'),
  agent('exauser', 'ExaUser'),
  agent('duckassistbot', 'DuckAssistBot'),
  agent('applebot', 'Applebot'),
]
