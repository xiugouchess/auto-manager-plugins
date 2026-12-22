export const MODEL_OPTIONS_SOURCE = 'openAICompatibleModel';

export const DEFAULT_CODEX_AGENT =
  'codex-tui/0.164.0 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.164.0)';
export const DEFAULT_CLAUDE_CODE_AGENT = 'claude-cli/2.1.308 (external, sdk-cli)';

export const CLIENT_CODEX = 'codex';
export const CLIENT_CLAUDE_CODE = 'claude_code';

export interface ClientRule {
  client: string;
  defaultAgent: string;
  contains: string[];
  exact: string[];
  prefixes: string[];
}

const LEGACY_DEFAULT_AGENTS = [
  'codex-tui/0.144.6 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.144.6)',
  'claude-cli/2.1.215 (external, sdk-cli)',
  'codex-tui/0.145.0 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.145.0)',
  'claude-cli/2.1.220 (external, sdk-cli)',
  'codex-tui/0.152.1 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.152.1)',
  'codex-tui/0.153.4 (Mac OS 15.5.0; arm64) xterm-256color (codex-tui; 0.153.4)',
  'claude-cli/2.1.236 (external, sdk-cli)',
];

const CLIENT_RULES: ClientRule[] = [
  {
    client: CLIENT_CLAUDE_CODE,
    defaultAgent: DEFAULT_CLAUDE_CODE_AGENT,
    contains: ['claude', 'sonnet', 'opus', 'haiku'],
    exact: ['cc'],
    prefixes: ['cc-', 'cc_'],
  },
  {
    client: CLIENT_CODEX,
    defaultAgent: DEFAULT_CODEX_AGENT,
    contains: ['gpt', 'codex', 'chatgpt', 'openai'],
    exact: ['o1', 'o3', 'o4'],
    prefixes: ['o1-', 'o3-', 'o4-'],
  },
];

function ruleMatchesModel(rule: ClientRule, model: string): boolean {
  for (const marker of rule.contains) {
    if (model.includes(marker)) {
      return true;
    }
  }
  for (const exact of rule.exact) {
    if (model === exact) {
      return true;
    }
  }
  for (const prefix of rule.prefixes) {
    if (model.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export function clientForModel(model: string): string {
  const normalized = String(model ?? '').trim().toLowerCase();
  for (const rule of CLIENT_RULES) {
    if (ruleMatchesModel(rule, normalized)) {
      return rule.client;
    }
  }
  return '';
}

export function defaultAgentForClient(client: string): string {
  const trimmed = String(client ?? '').trim();
  for (const rule of CLIENT_RULES) {
    if (rule.client === trimmed) {
      return rule.defaultAgent;
    }
  }
  return '';
}

export function defaultAgentForModel(model: string): string {
  return defaultAgentForClient(clientForModel(model));
}

export function clientForAgent(agent: string): string {
  const lower = String(agent ?? '').trim().toLowerCase();
  if (lower.startsWith('claude-cli/')) {
    return CLIENT_CLAUDE_CODE;
  }
  if (lower.startsWith('codex-tui/') || lower.startsWith('codex-cli/') || lower.includes('codex')) {
    return CLIENT_CODEX;
  }
  return '';
}

function isDefaultAgent(agent: string): boolean {
  for (const rule of CLIENT_RULES) {
    if (agent === rule.defaultAgent) {
      return true;
    }
  }
  return LEGACY_DEFAULT_AGENTS.includes(agent);
}

/**
 * Maintain default agent per model family while preserving custom user values of the same family.
 */
export function normalizeAgent(model: string, agent: string): string {
  const trimmed = String(agent ?? '').trim();
  const modelClient = clientForModel(model);
  const agentClient = clientForAgent(trimmed);
  if (
    trimmed === '' ||
    isDefaultAgent(trimmed) ||
    (modelClient !== '' && agentClient !== '' && agentClient !== modelClient)
  ) {
    const fallback = defaultAgentForModel(model);
    if (fallback !== '') {
      return fallback;
    }
  }
  return trimmed;
}

export function clientRuleSettingMeta(): Array<Record<string, unknown>> {
  return CLIENT_RULES.map((rule) => ({
    client: rule.client,
    defaultAgent: rule.defaultAgent,
    contains: [...rule.contains],
    exact: [...rule.exact],
    prefixes: [...rule.prefixes],
  }));
}

export function codexVersionFromAgent(agent: string): string {
  const firstField = String(agent ?? '').trim().split(/\s+/)[0] ?? '';
  const slashIdx = firstField.indexOf('/');
  if (slashIdx < 0) {
    return '';
  }
  return firstField.slice(slashIdx + 1).trim();
}
