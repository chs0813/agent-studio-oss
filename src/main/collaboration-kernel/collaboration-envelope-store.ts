import {
  ApprovalEnvelopeSchema,
  CollaborationReferenceSchema,
  GrantEnvelopeSchema,
  type ApprovalEnvelope,
  type CollaborationReference,
  type CollaborationScope,
  type GrantAction,
  type GrantEnvelope
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

type EnvelopeRow = { envelope_json: string; status: string }
export type PersistResult<T> = Readonly<{ replayed: boolean; value: T }>
export type GrantDecision = Readonly<{ allowed: boolean; reason: string | null }>

export class CollaborationEnvelopeStore {
  constructor(private readonly db: CollaborationDatabase) {}

  putReference(input: unknown): { replayed: boolean; reference: CollaborationReference } {
    const reference = CollaborationReferenceSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const serialized = JSON.stringify(reference)
      const existing = this.db
        .prepare('SELECT reference_json FROM collaboration_references WHERE ref_id = ?')
        .get(reference.refId) as { reference_json: string } | undefined
      if (existing) {
        if (existing.reference_json !== serialized) {
          throw new Error('collaboration_reference_conflict')
        }
        return { replayed: true, reference }
      }
      this.db
        .prepare(
          `INSERT INTO collaboration_references (
             ref_id, kind, scope_kind, scope_id, reference_json
           ) VALUES (?, ?, ?, ?, ?)`
        )
        .run(reference.refId, reference.kind, reference.scope.kind, reference.scope.id, serialized)
      return { replayed: false, reference }
    })
  }

  getReference(refId: string): CollaborationReference | null {
    const row = this.db
      .prepare('SELECT reference_json FROM collaboration_references WHERE ref_id = ?')
      .get(refId) as { reference_json: string } | undefined
    return row ? CollaborationReferenceSchema.parse(JSON.parse(row.reference_json)) : null
  }

  putGrant(input: unknown): PersistResult<GrantEnvelope> {
    const grant = GrantEnvelopeSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT envelope_json, status FROM collaboration_grants WHERE grant_id = ?')
        .get(grant.grantId) as EnvelopeRow | undefined
      if (existing) {
        const current = GrantEnvelopeSchema.parse(JSON.parse(existing.envelope_json))
        if (!sameGrantIdentity(current, grant)) {
          throw new Error('collaboration_grant_identity_conflict')
        }
        if (current.status !== 'active' && current.status !== grant.status) {
          throw new Error('collaboration_grant_terminal_conflict')
        }
        const replayed = existing.envelope_json === JSON.stringify(grant)
        this.db
          .prepare(
            'UPDATE collaboration_grants SET status = ?, envelope_json = ? WHERE grant_id = ?'
          )
          .run(grant.status, JSON.stringify(grant), grant.grantId)
        return { replayed, value: grant }
      }
      this.db
        .prepare(
          `INSERT INTO collaboration_grants (
             grant_id, subject_agent_id, scope_kind, scope_id, status, envelope_json,
             issued_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          grant.grantId,
          grant.subjectAgentId,
          grant.scope.kind,
          grant.scope.id,
          grant.status,
          JSON.stringify(grant),
          grant.issuedAt,
          grant.expiresAt ?? null
        )
      return { replayed: false, value: grant }
    })
  }

  getGrant(grantId: string): GrantEnvelope | null {
    const row = this.db
      .prepare('SELECT envelope_json FROM collaboration_grants WHERE grant_id = ?')
      .get(grantId) as { envelope_json: string } | undefined
    return row ? GrantEnvelopeSchema.parse(JSON.parse(row.envelope_json)) : null
  }

  listGrants(scope: CollaborationScope, subjectAgentId: string): GrantEnvelope[] {
    const rows = this.db
      .prepare(`SELECT envelope_json FROM collaboration_grants
      WHERE scope_kind = ? AND scope_id = ? AND subject_agent_id = ? AND status = 'active'
      ORDER BY issued_at DESC, grant_id LIMIT 100`)
      .all(scope.kind, scope.id, subjectAgentId) as EnvelopeRow[]
    return rows.map((row) => GrantEnvelopeSchema.parse(JSON.parse(row.envelope_json)))
  }

  authorizeGrant(input: {
    grantId: string
    subjectAgentId: string
    scope: CollaborationScope
    action: GrantAction
    at: string
  }): GrantDecision {
    const grant = this.getGrant(input.grantId)
    if (!grant) {
      return { allowed: false, reason: 'grant_not_found' }
    }
    if (grant.subjectAgentId !== input.subjectAgentId) {
      return { allowed: false, reason: 'grant_subject_mismatch' }
    }
    if (grant.scope.kind !== input.scope.kind || grant.scope.id !== input.scope.id) {
      return { allowed: false, reason: 'grant_scope_mismatch' }
    }
    if (!grant.actions.includes(input.action)) {
      return { allowed: false, reason: 'grant_action_denied' }
    }
    if (grant.status !== 'active') {
      return { allowed: false, reason: `grant_${grant.status}` }
    }
    const at = Date.parse(input.at)
    if (grant.notBefore && at < Date.parse(grant.notBefore)) {
      return { allowed: false, reason: 'grant_not_yet_active' }
    }
    if (grant.expiresAt && at >= Date.parse(grant.expiresAt)) {
      return { allowed: false, reason: 'grant_expired' }
    }
    return { allowed: true, reason: null }
  }

  putApproval(input: unknown): PersistResult<ApprovalEnvelope> {
    const approval = ApprovalEnvelopeSchema.parse(input)
    return withImmediateTransaction(this.db, () => {
      const existing = this.db
        .prepare('SELECT envelope_json, status FROM collaboration_approvals WHERE approval_id = ?')
        .get(approval.approvalId) as EnvelopeRow | undefined
      if (existing) {
        const current = ApprovalEnvelopeSchema.parse(JSON.parse(existing.envelope_json))
        if (!sameApprovalIdentity(current, approval)) {
          throw new Error('collaboration_approval_identity_conflict')
        }
        if (current.status !== 'pending' && current.status !== approval.status) {
          throw new Error('collaboration_approval_terminal_conflict')
        }
        const replayed = existing.envelope_json === JSON.stringify(approval)
        this.db
          .prepare(
            'UPDATE collaboration_approvals SET status = ?, envelope_json = ? WHERE approval_id = ?'
          )
          .run(approval.status, JSON.stringify(approval), approval.approvalId)
        return { replayed, value: approval }
      }
      this.db
        .prepare(
          `INSERT INTO collaboration_approvals (
             approval_id, scope_kind, scope_id, action, status, envelope_json,
             requested_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          approval.approvalId,
          approval.scope.kind,
          approval.scope.id,
          approval.action,
          approval.status,
          JSON.stringify(approval),
          approval.requestedAt,
          approval.expiresAt ?? null
        )
      return { replayed: false, value: approval }
    })
  }

  getApproval(approvalId: string): ApprovalEnvelope | null {
    const row = this.db
      .prepare('SELECT envelope_json FROM collaboration_approvals WHERE approval_id = ?')
      .get(approvalId) as { envelope_json: string } | undefined
    return row ? ApprovalEnvelopeSchema.parse(JSON.parse(row.envelope_json)) : null
  }
}

function sameGrantIdentity(left: GrantEnvelope, right: GrantEnvelope): boolean {
  return (
    left.grantId === right.grantId &&
    left.subjectAgentId === right.subjectAgentId &&
    left.actorId === right.actorId &&
    left.scope.kind === right.scope.kind &&
    left.scope.id === right.scope.id &&
    left.issuedBy === right.issuedBy &&
    left.issuedAt === right.issuedAt &&
    left.versionHash === right.versionHash &&
    JSON.stringify(left.actions) === JSON.stringify(right.actions) &&
    JSON.stringify(left.constraints) === JSON.stringify(right.constraints)
  )
}

function sameApprovalIdentity(left: ApprovalEnvelope, right: ApprovalEnvelope): boolean {
  return (
    left.approvalId === right.approvalId &&
    left.scope.kind === right.scope.kind &&
    left.scope.id === right.scope.id &&
    left.action === right.action &&
    left.requestedBy === right.requestedBy &&
    left.requestedAt === right.requestedAt &&
    left.inputDigest === right.inputDigest &&
    left.planDigest === right.planDigest
  )
}
