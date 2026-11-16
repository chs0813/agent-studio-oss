import { mkdirSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { completedFileRound } from './workflow-review-intent-native.fixture'

describe('accepted artifact authority remains bound to its native producer', () => {
  it('keeps the executed root when the current registry broadens its workspace afterward', async () => {
    const { f, agent, root } = await completedFileRound()
    try {
      const sent = f.provider.sends.find((entry) => entry.binding.managedAgentId === agent.id)
      expect(realpathSync(sent!.binding.cwd!)).toBe(root)
      agent.workspacePath = dirname(root)
      expect(f.dispatcher.promote('intent').contract.acceptedArtifactAuthority?.approvedRoot).toBe(
        root
      )
    } finally {
      f.db.close()
    }
  })

  it('refuses a current registry session different from the completed native session', async () => {
    const { f, agent } = await completedFileRound()
    try {
      agent.providerSession = { key: 'session_id', id: 'unrelated-session' }
      expect(() => f.dispatcher.promote('intent')).toThrow(
        'workflow_review_accepted_artifact_identity_mismatch'
      )
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })

  it('pins the frozen root and never the current registry workspace, unrelated or not', async () => {
    const { f, agent, root } = await completedFileRound()
    try {
      // A different, existing directory is registered for the same agent AFTER the run. The
      // promotion must still authorize the frozen root, so this registry change can neither move
      // the accepted file's root nor be certified as the root itself.
      const unrelated = join(root, 'unrelated-workspace')
      mkdirSync(unrelated)
      agent.workspacePath = unrelated
      const authority = f.dispatcher.promote('intent').contract.acceptedArtifactAuthority
      expect(authority?.approvedRoot).toBe(root)
      expect(authority?.approvedRoot).not.toBe(realpathSync(unrelated))
    } finally {
      f.db.close()
    }
  })

  it('refuses an accept whose frozen root does not actually contain the accepted file', async () => {
    const { f, root } = await completedFileRound()
    try {
      // The frozen root is tampered to a real but unrelated directory: the same bytes are not
      // under it, so the artifact cannot be certified from that root and is refused rather than
      // shown with a root the run was never authorized under. This is the containment half.
      const unrelated = join(root, 'unrelated-workspace')
      mkdirSync(unrelated)
      f.db.db
        .prepare(
          'UPDATE studio_workflow_execution_bindings SET approved_root = ? ' +
            "WHERE node_id = 'executor'"
        )
        .run(realpathSync(unrelated))
      expect(() => f.dispatcher.promote('intent')).toThrow(
        'workflow_review_accepted_artifact_root_mismatch'
      )
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })
  it('refuses an accept whose frozen execution host is not one this build may read', async () => {
    const { f } = await completedFileRound()
    try {
      // The host is part of the frozen authority. A remote host cannot be certified as local, so
      // a frozen non-local host is refused rather than quietly treated as readable here.
      f.db.db
        .prepare(
          "UPDATE studio_workflow_execution_bindings SET execution_host_id = 'ssh:elsewhere' " +
            "WHERE node_id = 'executor'"
        )
        .run()
      expect(() => f.dispatcher.promote('intent')).toThrow(
        'workflow_review_accepted_artifact_host_untrusted'
      )
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })

  it('refuses an accept for a run whose authority was never frozen', async () => {
    const { f } = await completedFileRound()
    try {
      // A row that predates freezing has no authority. It must fail closed rather than fall back
      // to re-deriving the root from current registry state — the exact hole this change closes.
      f.db.db
        .prepare(
          'UPDATE studio_workflow_execution_bindings SET approved_root = NULL, ' +
            "execution_host_id = NULL WHERE node_id = 'executor'"
        )
        .run()
      expect(() => f.dispatcher.promote('intent')).toThrow(
        'workflow_review_accepted_artifact_root_unavailable'
      )
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })
})
