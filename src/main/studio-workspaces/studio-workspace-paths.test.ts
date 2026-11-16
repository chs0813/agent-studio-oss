import { describe, expect, it } from 'vitest'
import { studioWorkspaceSegment, studioWorkspacePath } from './studio-workspace-paths'

describe('Studio workspace paths on the execution host', () => {
  it('keeps Chinese readable and removes common Agent prefixes from short IDs', () => {
    expect(
      studioWorkspaceSegment(
        '工程执行 · Codex',
        'managed-agent-bdb80c18-b8a6-4583-b224-34b48e27dc64'
      )
    ).toBe('工程执行-Codex-bdb80c18')
    expect(studioWorkspaceSegment('开发部', 'unit-de6145db0590')).toBe('开发部-de6145db')
  })
  it('normalizes reserved names, separators and control characters on every platform', () => {
    expect(studioWorkspaceSegment('CON', 'unit-12345678')).toBe('_CON-12345678')
    expect(studioWorkspaceSegment('../a\\b:*?\u0000', 'unit-12345678')).not.toMatch(/[\\/:*?]/)
    expect(
      studioWorkspaceSegment(String.fromCharCode(0), 'unit-12345678').includes(
        String.fromCharCode(0)
      )
    ).toBe(false)
    expect(() => studioWorkspaceSegment('test', '')).toThrow('studio_workspace_owner_invalid')
  })
  it('extends colliding short codes without changing the stable owner', () => {
    const id = 'managed-agent-12345678-aaaa-4321-aaaa-aaaaaaaaaaaa'
    expect(studioWorkspaceSegment('工程', id, 12)).toBe('工程-12345678aaaa')
    expect(studioWorkspaceSegment('工程', id)).not.toBe(
      studioWorkspaceSegment('工程', 'managed-agent-87654321-aaaa-4321-aaaa-aaaaaaaaaaaa')
    )
  })
  it('uses host path semantics and rejects relative roots', () => {
    const owner = {
      kind: 'agent',
      id: 'unit-12345678',
      name: '成员',
      department: { id: 'unit-abcdef12', name: '开发部' }
    } as const
    expect(studioWorkspacePath('/remote/home/Agent Studio', 'posix', owner)).toBe(
      '/remote/home/Agent Studio/部门/开发部-abcdef12/成员/成员-12345678'
    )
    expect(studioWorkspacePath('C:\\Users\\cui\\Documents\\Agent Studio', 'win32', owner)).toBe(
      'C:\\Users\\cui\\Documents\\Agent Studio\\部门\\开发部-abcdef12\\成员\\成员-12345678'
    )
    expect(() => studioWorkspacePath('relative', 'posix', owner)).toThrow(
      'studio_workspace_root_invalid'
    )
  })
  it('does not append an Agent name to the single chief directory', () => {
    expect(studioWorkspacePath('/root', 'posix', { kind: 'chief' })).toBe('/root/总管')
  })
})

it('keeps collision-expanded mixed Unicode path components within filesystem byte limits', () => {
  const segment = studioWorkspaceSegment('🧠'.repeat(20) + '成员'.repeat(20), 'arbitrary-owner', 64)
  expect(Buffer.byteLength(segment, 'utf8')).toBeLessThanOrEqual(255)
  expect(segment).not.toContain('�')
})
