import type { CliDefinition } from '../distributions/cli.js'
import { createCodeBuddyAgentAdapter } from './codebuddy/adapter.js'
import { createGeminiAgentAdapter } from './gemini/adapter.js'
import { antigravity, cursor, devin, goose, junie, kiro, trae, vibe } from './releases.js'

export const cliCatalog: readonly CliDefinition[] = [
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', npm: '@google/gemini-cli', probe: {}, extend: createGeminiAgentAdapter },
  { id: 'antigravity', name: 'Google Antigravity CLI', command: 'antigravity', explicitOnly: true, binary: antigravity },
  { id: 'qwen', name: 'Qwen Code', command: 'qwen', npm: '@qwen-code/qwen-code' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', npm: '@opencode/cli', homeBin: '.opencode/bin' },
  { id: 'kimi', name: 'Kimi Code', command: 'kimi', npm: '@moonshot-ai/kimi-code', minNode: [24, 15] },
  { id: 'copilot', name: 'GitHub Copilot CLI', command: 'copilot', npm: '@github/copilot' },
  { id: 'cursor', name: 'Cursor CLI', command: 'cursor-agent', homeBin: '.cursor/bin', binary: cursor },
  {
    id: 'qoder', name: 'Qoder CLI', command: 'qodercli', npm: '@qoder-ai/qodercli',
    probe: { help: { pattern: /(?:^|[\s,])--acp(?=[\s=,]|$)/, label: 'ACP 入口' } },
  },
  { id: 'trae', name: 'TRAE CLI', command: 'traecli', binary: trae, probe: {} },
  { id: 'kiro', name: 'Kiro CLI', command: 'kiro-cli', homeBin: '.kiro/bin', binary: kiro },
  { id: 'goose', name: 'Goose', command: 'goose', binary: goose },
  { id: 'kilo', name: 'Kilo CLI', command: 'kilo', aliases: ['kilocode'], npm: '@kilocode/cli' },
  { id: 'vibe', name: 'Mistral Vibe', command: 'vibe-acp', binary: vibe },
  { id: 'augment', name: 'Augment Auggie CLI', command: 'auggie', npm: '@augmentcode/auggie' },
  { id: 'junie', name: 'JetBrains Junie', command: 'junie', binary: junie },
  { id: 'droid', name: 'Factory Droid', command: 'droid', npm: 'droid' },
  {
    id: 'codebuddy',
    name: 'CodeBuddy Code',
    command: 'codebuddy',
    aliases: ['codebuddy-code'],
    npm: '@tencent-ai/codebuddy-code',
    extend: createCodeBuddyAgentAdapter,
  },
  { id: 'cline', name: 'Cline CLI', command: 'cline', npm: 'cline' },
  {
    id: 'pi',
    name: 'pi ACP',
    command: 'pi-acp',
    npm: 'pi-acp',
    companion: { command: 'pi', npm: '@earendil-works/pi-coding-agent' },
  },
  {
    id: 'amp',
    name: 'Amp ACP',
    command: 'amp-acp',
    npm: 'amp-acp',
    companion: { command: 'amp', npm: '@ampcode/cli' },
  },
  { id: 'devin', name: 'Devin CLI', command: 'devin', binary: devin },
  { id: 'grok', name: 'Grok Build', command: 'grok', npm: '@xai-official/grok' },
  { id: 'minimax', name: 'MiniMax Code', command: 'code-acp', npm: '@minimax-ai/code-acp' },
  { id: 'deepagents', name: 'DeepAgents ACP', command: 'deepagents-acp', npm: 'deepagents-acp' },
]
