export interface ModelOption {
  id: string;
  name: string;
  provider: string;
  providerId?: string;
  source?: 'discovered' | 'manual';
  isFree?: boolean;
}

/**
 * Unconfigured sentinel when no Gateway provider / model has been discovered yet.
 * Never ship fabricated cloud model defaults as live operational truth.
 */
export const UNCONFIGURED_MODEL_ID = 'unconfigured';

export const HARNESS_OPTIONS = [
  { id: 'opencode', name: 'OpenCode CLI' },
  { id: 'codex', name: 'OpenAI Codex CLI' },
  { id: 'claude_code', name: 'Claude Code CLI' },
  { id: 'gemini_cli', name: 'Gemini CLI' },
  { id: 'qwen_code', name: 'Qwen Code CLI' },
  { id: 'aider', name: 'Aider' },
  { id: 'agy', name: 'Antigravity CLI (agy)' },
  { id: 'custom', name: 'Custom CLI' },
];