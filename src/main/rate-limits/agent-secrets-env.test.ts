import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readAgentSecret } from './agent-secrets-env'

afterEach(() => vi.unstubAllEnvs())

describe('shared provider key file', () => {
  it('prefers the environment, then reads the file, and tolerates a missing file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'agent-secrets-'))
    const file = join(folder, 'providers.env')
    writeFileSync(file, '# keys\nMINIMAX_API_KEY="from-file"\nexport OTHER=x\nEMPTY=\n')
    vi.stubEnv('AGENT_SECRETS_ENV_FILE', file)
    vi.stubEnv('MINIMAX_API_KEY', '')
    expect(readAgentSecret('MINIMAX_API_KEY')).toBe('from-file')
    expect(readAgentSecret('OTHER')).toBe('x')
    expect(readAgentSecret('EMPTY')).toBeNull()
    vi.stubEnv('MINIMAX_API_KEY', 'from-env')
    expect(readAgentSecret('MINIMAX_API_KEY')).toBe('from-env')
    vi.stubEnv('AGENT_SECRETS_ENV_FILE', join(folder, 'missing.env'))
    expect(readAgentSecret('OTHER')).toBeNull()
    rmSync(folder, { recursive: true, force: true })
  })
})
