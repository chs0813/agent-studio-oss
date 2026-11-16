import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { it, expect } from 'vitest'

it('plans all three defaults reproducibly and rejects incomplete snapshots without writing data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-tier-plan-'))
  try {
    const file = join(dir, 'snapshot.json')
    const names = ['中書省', '門下省', '欽天監']
    const systems = ['claude', 'codex', 'hermes']
    const snapshot = {
      roles: names.map((name, i) => ({ id: `role-${i}`, name })),
      agents: systems.map((system, i) => ({
        agentId: `agent-${i}`,
        system,
        assignments: [{ projectId: null, roleIds: [`role-${i}`] }]
      }))
    }
    writeFileSync(file, JSON.stringify(snapshot))
    const run = () =>
      spawnSync(process.execPath, ['config/scripts/plan-think-tank-tiers.mjs', file], {
        encoding: 'utf8'
      })
    const result = run()
    expect(result.status).toBe(0)
    expect(
      JSON.parse(result.stdout).map((call: { arguments: { tier: string } }) => call.arguments.tier)
    ).toEqual(['strong', 'strong', 'standard'])
    expect(run().stdout).toBe(result.stdout)
    writeFileSync(file, JSON.stringify({ roles: [], agents: [] }))
    expect(run().status).toBe(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
