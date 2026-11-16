import { cpSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { EvolveCommandClient } from './evolve-command-client'
import type { StudioKnowledgeApproval } from '../../shared/studio-knowledge-approval'
import type { StudioKnowledgeReviewResponse } from '../../shared/studio-knowledge-api'
import type { StudioKnowledgeOperatorReview } from './studio-knowledge-operator-review'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import { readStudioKnowledgeApprovalDecision } from '../studio-messaging/studio-knowledge-approval'

/** Copy code unchanged; replace only the isolated profile's paths and original CLI entry. */
export function preparePublicEvolveFixture(source: string, base: string, python: string) {
  const runtimeRoot = join(base, 'runtime')
  mkdirSync(runtimeRoot)
  for (const name of ['evolve', 'schemas']) {
    cpSync(join(source, name), join(runtimeRoot, name), {
      recursive: true,
      filter: (path) => !path.includes('__pycache__')
    })
  }
  const paths = {
    database: join(base, 'fixture.sqlite'),
    vault: join(base, 'vault'),
    workspace: join(base, 'workspace'),
    runtime: runtimeRoot
  }
  mkdirSync(paths.vault)
  mkdirSync(paths.workspace)
  const original = readFileSync(join(source, 'config', 'evolve.toml'), 'utf8')
  const cliMatch = /^cli\s*=\s*"([^"]+)"\s*$/m.exec(original)
  if (!cliMatch) {
    throw new Error('fixture_original_cli_missing')
  }
  const originalCli = cliMatch[1]
  const wrapper = join(base, 'studio-cli')
  writeFileSync(
    wrapper,
    `#!${python}\nimport os,sys\nos.environ['ORCA_USER_DATA_PATH']=${JSON.stringify(base)}\nos.execv(${JSON.stringify(originalCli)},[${JSON.stringify(originalCli)},*sys.argv[1:]])\n`
  )
  chmodSync(wrapper, 0o700)
  let section = ''
  const replaced = new Set<string>()
  const config = original
    .split('\n')
    .map((line) => {
      if (/^\[.*\]$/.test(line)) {
        section = line
      }
      const key = /^([a-z_]+)\s*=/.exec(line)?.[1]
      if (section === '[paths]' && key) {
        const entry = Object.entries(paths).find(([name]) => name === key)
        if (entry) {
          replaced.add(key)
          return `${key} = ${JSON.stringify(entry[1])}`
        }
      }
      if (section === '[studio]' && key === 'cli') {
        replaced.add('cli')
        return `cli = ${JSON.stringify(wrapper)}`
      }
      return line
    })
    .join('\n')
  expect([...replaced].sort()).toEqual(['cli', 'database', 'runtime', 'vault', 'workspace'])
  mkdirSync(join(runtimeRoot, 'config'))
  writeFileSync(join(runtimeRoot, 'config', 'evolve.toml'), config)
  return { runtimeRoot, paths }
}

export async function approvePreviouslyDeclinedSnapshot(
  client: EvolveCommandClient,
  service: StudioKnowledgeOperatorReview,
  knowledge: StudioKnowledgeApproval,
  declined: StudioKnowledgeReviewResponse,
  repository: RoomV2Repository
) {
  if (!declined.ok) {
    throw new Error('reconsider_decline_missing')
  }
  const repeatedDecline = await service.review({ knowledge, decision: 'decline' })
  expect(repeatedDecline).toMatchObject({
    ok: true,
    status: 'declined',
    approvalRef: declined.approvalRef,
    applied: false
  })
  const beforeAgain = await client.detail({ knowledgeId: knowledge.knowledgeId })
  expect(beforeAgain).toEqual({
    ok: true,
    detail: {
      knowledgeId: knowledge.knowledgeId,
      sourceRevision: knowledge.sourceRevision,
      snapshot: knowledge.snapshot
    }
  })
  const approved = await service.review({ knowledge, decision: 'approve' })
  expect(approved).toMatchObject({ ok: true, status: 'approved', applied: true })
  if (!approved.ok) {
    throw new Error('reconsider_approval_missing')
  }
  expect(approved.approvalRef).not.toBe(declined.approvalRef)
  const repeatedApprove = await service.review({ knowledge, decision: 'approve' })
  expect(repeatedApprove).toMatchObject({
    ok: true,
    approvalRef: approved.approvalRef,
    applied: true
  })
  const proofs = [declined.approvalRef, approved.approvalRef].map((reference) => {
    const [roomId, attentionId] = new URL(reference).pathname
      .slice(1)
      .split('/')
      .map(decodeURIComponent)
    return readStudioKnowledgeApprovalDecision(repository, roomId, attentionId)
  })
  expect(proofs).toMatchObject([
    { ok: true, status: 'declined' },
    { ok: true, status: 'approved' }
  ])
  return { repeatedDecline, beforeAgain, approved, repeatedApprove, proofs }
}
