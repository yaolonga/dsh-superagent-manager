import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { panelToken, removePersistedPanelToken } from '../src/server/infra/dsh-client.js'
import { isProfileUp } from '../src/shared/types.js'

describe('panelToken persistence and profile state classification', () => {
  it('persists panel tokens outside bundle logs and falls back when logs are removed', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-token-test-'))
    const logsDir = join(root, 'artifacts')
    const tokensFile = join(root, 'panel-tokens.json')
    try {
      const logFile = join(logsDir, 'dsh-superagent-demo-1.log')
      mkdirSync(logsDir, { recursive: true })
      writeFileSync(logFile, 'ready at http://127.0.0.1:43999/?token=tok_abc_123\n', 'utf8')

      const fromLog = panelToken(43999, logsDir, tokensFile)
      expect(fromLog?.token).toBe('tok_abc_123')
      expect(fromLog?.host).toBe('127.0.0.1')

      // Delete logs directory completely (simulating bundle upgrade)
      rmSync(logsDir, { recursive: true, force: true })
      const persisted = panelToken(43999, logsDir, tokensFile)
      expect(persisted?.token).toBe('tok_abc_123')
      expect(persisted?.host).toBe('127.0.0.1')

      // Removal clears persisted record
      removePersistedPanelToken(43999, tokensFile)
      const afterRemove = panelToken(43999, logsDir, tokensFile)
      expect(afterRemove).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('classifies running vs stopped states accurately', () => {
    expect(isProfileUp('ready')).toBe(true)
    expect(isProfileUp('starting')).toBe(true)
    expect(isProfileUp('running')).toBe(true)
    expect(isProfileUp('http 401')).toBe(true)
    expect(isProfileUp('stopped')).toBe(false)
    expect(isProfileUp('down')).toBe(false)
    expect(isProfileUp('unknown')).toBe(false)
    expect(isProfileUp(undefined)).toBe(false)
  })
})
