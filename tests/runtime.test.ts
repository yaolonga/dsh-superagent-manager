import { describe, expect, it } from 'vitest'
import { IS_WIN_HOST, RUNTIME_HOME, toHostPath, WSL_INFO } from '../src/server/infra/runtime'

describe('RuntimeAdapter', () => {
  it('resolves a non-empty POSIX RUNTIME_HOME', () => {
    expect(RUNTIME_HOME).toBeTruthy()
    if (IS_WIN_HOST) {
      expect(RUNTIME_HOME.startsWith('/')).toBe(true)
    }
  })

  it('maps POSIX runtime paths to host paths correctly', () => {
    const sample = '/home/demo/.dsh-super-agent-manager/config/config.json'
    const mapped = toHostPath(sample)
    if (IS_WIN_HOST && WSL_INFO.available && WSL_INFO.distro) {
      expect(mapped).toBe(`\\\\wsl.localhost\\${WSL_INFO.distro}\\home\\demo\\.dsh-super-agent-manager\\config\\config.json`)
    } else {
      expect(mapped).toBe(sample)
    }
  })

  it('leaves already-Windows paths untouched', () => {
    const winPath = 'H:\\projects\\AI\\dsh-superagent-manager'
    expect(toHostPath(winPath)).toBe(winPath)
  })
})
