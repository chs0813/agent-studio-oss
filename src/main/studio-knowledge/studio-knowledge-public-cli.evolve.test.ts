import { EvolveResponseSchema, type EvolveResponse } from '../../shared/studio-knowledge-api'
import { DatabaseSync } from 'node:sqlite'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { runProcess, type ProcessSpec } from '../../shared/child-process/run-process'
import { studioKnowledgeReviewEntrySchema } from '../../shared/studio-knowledge'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrcaRuntimeRpcServer } from '../runtime/runtime-rpc'
import { readStudioKnowledgeApprovalDecision } from '../studio-messaging/studio-knowledge-approval'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'
import { StudioKnowledgeOperatorReview } from './studio-knowledge-operator-review'
import { EvolveCommandClient } from './evolve-command-client'
import {
  preparePublicEvolveFixture,
  approvePreviouslyDeclinedSnapshot
} from './studio-knowledge-public-cli.fixture'

const source = process.env.EVOLVE_INTEGRATION_ROOT
const python = process.env.EVOLVE_INTEGRATION_PYTHON
const evidencePath = process.env.EVOLVE_STUDIO_EVIDENCE_PATH

it.runIf(!!source && !!python && process.platform !== 'win32')(
  'reads public exact source before and after real operator proof and authenticated Evolve consumption',
  async () => {
    if (!source || !python) {
      throw new Error('integration_configuration_missing')
    }
    const revision = await runProcess({
      program: 'git',
      args: ['-C', source, 'rev-parse', 'HEAD'],
      timeoutMs: 5000
    })
    expect(revision.code).toBe(0)
    const clean = await runProcess({
      program: 'git',
      args: ['-C', source, 'diff', '--name-only', 'HEAD', '--', 'evolve', 'schemas'],
      timeoutMs: 5000
    })
    expect(clean.stdout.trim()).toBe('')
    const base = mkdtempSync(join(tmpdir(), 'studio-public-evolve-'))
    const fixture = preparePublicEvolveFixture(source, base, python)
    const repository = new RoomV2Repository(':memory:')
    const deliver = vi.fn(async () => {})
    studioApprovalsFor(repository, { deliver })
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(null),
      userDataPath: base,
      readStudioKnowledgeApproval: ({ roomId, attentionId }) =>
        readStudioKnowledgeApprovalDecision(repository, roomId, attentionId)
    })
    const commands: { verb: string; input: unknown; code: number | null; response: unknown }[] = []
    const runPublic = async (spec: ProcessSpec) => {
      const result = await runProcess(spec)
      commands.push({
        verb: spec.args?.[2] ?? '',
        input: JSON.parse(spec.input ?? '{}'),
        code: result.code,
        response: result.stdout.trim() ? JSON.parse(result.stdout) : null
      })
      return result
    }
    const client = new EvolveCommandClient({
      runtimeRoot: fixture.runtimeRoot,
      python,
      run: runPublic
    })
    const context = async (
      task: string
    ): Promise<{ task: string; response: EvolveResponse; ids: string[] }> => {
      const result = await runPublic({
        program: python,
        args: ['-m', 'evolve', 'context_pack'],
        cwd: fixture.runtimeRoot,
        input: JSON.stringify({ task }),
        timeoutMs: 10_000
      })
      const response = EvolveResponseSchema.parse(JSON.parse(result.stdout))
      if (!response.ok) {
        expect(response.error.code).toBe('empty')
        expect(result.code).toBe(4)
        return { task, response, ids: [] }
      }
      expect(result.code).toBe(0)
      const items = z
        .object({ items: z.array(z.object({ id: z.string() })) })
        .parse(response.result).items
      return { task, response, ids: items.map((item) => item.id) }
    }
    const cases: unknown[] = []
    try {
      await server.start()
      for (const scenario of [
        'approve',
        'source_changed',
        'decline',
        'repeat',
        'superseded',
        'reconsider'
      ]) {
        const proposed = await runProcess({
          program: python,
          args: ['-m', 'evolve', 'propose'],
          cwd: fixture.runtimeRoot,
          input: JSON.stringify({
            draft: {
              type: 'method',
              title: `Public fixture ${scenario}`,
              scope: 'global',
              systems: [],
              signature: `public-detail-${scenario}`,
              evidence: [],
              supersedes: null,
              body: '## 场景\n公开接口核验。\n## 做法\n检查真实原记录。\n## 怎么验证\n核对原operator决定。\n## 不适用于\n调用者自报。'
            }
          }),
          timeoutMs: 10_000
        })
        expect(proposed.code).toBe(0)
        const envelope = EvolveResponseSchema.parse(JSON.parse(proposed.stdout))
        if (!envelope.ok) {
          throw new Error('public_fixture_proposal_failed')
        }
        const knowledgeId = z
          .string()
          .regex(/^k-[a-f0-9]{16}$/)
          .parse(envelope.result.id)
        const before = await client.detail({ knowledgeId })
        if (!before.ok) {
          throw new Error('public_fixture_detail_failed')
        }
        expect(before.detail.snapshot.metadata.status).toBe('candidate')
        const indexSource = join(fixture.paths.workspace, `index-${scenario}.txt`)
        writeFileSync(indexSource, `Local fixture index bootstrap for ${scenario}.`)
        const indexed = await runPublic({
          program: python,
          args: ['-m', 'evolve', 'ingest'],
          cwd: fixture.runtimeRoot,
          input: JSON.stringify({ path: indexSource }),
          timeoutMs: 10_000
        })
        expect(indexed.code).toBe(0)
        expect(EvolveResponseSchema.parse(JSON.parse(indexed.stdout))).toMatchObject({ ok: true })
        const task = before.detail.snapshot.metadata.title
        const beforeContext = await context(task)
        expect(beforeContext.ids).not.toContain(knowledgeId)
        const service = new StudioKnowledgeOperatorReview(repository, {
          applyReviewedStatus: async (input) => {
            if (scenario === 'source_changed') {
              const current = await client.knowledgeList({ filters: { id: knowledgeId }, limit: 1 })
              if (!current.ok) {
                throw new Error('public_fixture_source_unavailable')
              }
              const entry = z
                .object({ items: z.array(studioKnowledgeReviewEntrySchema).length(1) })
                .parse(current.result).items[0]
              const relative = new URL(entry.link ?? '').searchParams.get('file')
              if (!relative) {
                throw new Error('public_fixture_source_link_missing')
              }
              const path = resolve(fixture.paths.vault, relative)
              expect(path.startsWith(`${fixture.paths.vault}${sep}`)).toBe(true)
              appendFileSync(path, '\nA concurrent edit after the operator decision.\n')
            }
            return client.applyReviewedStatus(input)
          }
        })
        const knowledge = { ...before.detail, action: 'active' as const }
        const reviewed = await service.review({
          knowledge,
          decision: scenario === 'decline' || scenario === 'reconsider' ? 'decline' : 'approve'
        })
        if (!reviewed.ok) {
          throw new Error('public_fixture_review_failed')
        }
        expect(reviewed.status).toBe(
          scenario === 'decline' || scenario === 'reconsider' ? 'declined' : 'approved'
        )
        expect(reviewed.applied, JSON.stringify({ scenario, reviewed })).toBe(
          scenario !== 'decline' && scenario !== 'source_changed' && scenario !== 'reconsider'
        )
        if (scenario === 'decline' || scenario === 'reconsider') {
          expect(reviewed.result).toBeNull()
          expect(
            await client.applyReviewedStatus({
              knowledge_id: knowledgeId,
              status: 'active',
              approval_ref: reviewed.approvalRef,
              decided_by: 'user'
            })
          ).toMatchObject({ ok: false, error: { code: 'invalid' } })
        } else if (scenario === 'source_changed') {
          expect(reviewed.result).toMatchObject({ ok: false, error: { code: 'invalid' } })
        } else {
          expect(reviewed.result).toMatchObject({ ok: true, result: { status: 'active' } })
        }
        const afterDecisionContext = await context(task)
        expect(afterDecisionContext.ids.includes(knowledgeId)).toBe(reviewed.applied)
        if (scenario === 'repeat') {
          expect(await service.review({ knowledge, decision: 'approve' })).toMatchObject({
            ok: true,
            approvalRef: reviewed.approvalRef,
            applied: true,
            result: { ok: true }
          })
        }
        const transitions: unknown[] = []
        if (scenario === 'reconsider') {
          transitions.push(
            await approvePreviouslyDeclinedSnapshot(
              client,
              service,
              knowledge,
              reviewed,
              repository
            )
          )
        }
        if (scenario === 'superseded') {
          const active = await client.detail({ knowledgeId })
          if (!active.ok) {
            throw new Error('public_fixture_active_detail_failed')
          }
          const retired = await service.review({
            knowledge: { ...active.detail, action: 'retired' },
            decision: 'approve'
          })
          expect(retired).toMatchObject({
            ok: true,
            applied: true,
            result: { ok: true, result: { id: knowledgeId, status: 'retired' } }
          })
          const replay = await service.review({ knowledge, decision: 'approve' })
          expect(replay).toMatchObject({
            ok: true,
            status: 'approved',
            approvalRef: reviewed.approvalRef,
            applied: false,
            result: { ok: true, result: { id: knowledgeId, status: 'retired' } }
          })
          transitions.push({ active, retired, replay })
        }
        const after = await client.detail({ knowledgeId })
        if (!after.ok) {
          throw new Error('public_fixture_final_detail_failed')
        }
        const expectedStatus =
          scenario === 'superseded'
            ? 'retired'
            : scenario === 'approve' || scenario === 'repeat' || scenario === 'reconsider'
              ? 'active'
              : 'candidate'
        expect(after.detail.snapshot.metadata.status).toBe(expectedStatus)
        const finalContext = await context(task)
        expect(finalContext.ids.includes(knowledgeId)).toBe(expectedStatus === 'active')
        const db = new DatabaseSync(fixture.paths.database, { readOnly: true })
        const row = db
          .prepare('SELECT count(*) AS count FROM approvals WHERE knowledge_id=?')
          .get(knowledgeId)
        db.close()
        const approvals = z.object({ count: z.number() }).parse(row).count
        expect(approvals).toBe(scenario === 'superseded' ? 2 : expectedStatus === 'active' ? 1 : 0)
        const ref = new URL(reviewed.approvalRef)
        const [roomId, attentionId] = ref.pathname.slice(1).split('/').map(decodeURIComponent)
        const proof = readStudioKnowledgeApprovalDecision(repository, roomId, attentionId)
        expect(proof).toMatchObject({
          ok: true,
          status: reviewed.status,
          decision: { actor: { kind: 'operator', id: 'studio:local-user' } }
        })
        cases.push({
          scenario,
          before,
          reviewed,
          after,
          approvals,
          proof,
          transitions,
          retrieval: {
            before: beforeContext,
            afterDecision: afterDecisionContext,
            final: finalContext
          }
        })
      }
      expect(deliver).not.toHaveBeenCalled()
      const room = repository.getRoomByIdempotencyKey('studio:knowledge-governance:v1')
      if (!room) {
        throw new Error('public_fixture_governance_room_missing')
      }
      expect(repository.listMembers(room.id)).toEqual([])
      expect(repository.listAttentionItems(room.id)).toHaveLength(8)
      if (evidencePath) {
        writeFileSync(
          evidencePath,
          JSON.stringify(
            {
              sourceSha: revision.stdout.trim(),
              publicCli: ['-m', 'evolve'],
              productionDeploymentChanged: false,
              commands,
              cases,
              nativeEvents: repository.listEvents(room.id).events
            },
            null,
            2
          )
        )
      }
    } finally {
      await server.stop()
      repository.close()
      rmSync(base, { recursive: true, force: true })
    }
  },
  45_000
)
