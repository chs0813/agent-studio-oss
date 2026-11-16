import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { createWorkBuddyDesktopAdapter } from '../../src/main/native-session/workbuddy-desktop-adapter'
import { workBuddyCanaryIdentitySchema } from '../../src/main/native-session/workbuddy-canary-identity.fixture'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'
import { workflowLaunchSource } from '../../src/main/workflow-n8n/n8n-workflow-launch.fixture'
import type { WorkflowLaunchAcceptanceProvider } from '../../src/main/workflow-n8n/n8n-workflow-launch-provider.fixture'

const journalSchema = z.object({
  nativeIdentityDigest: z.string(),
  submitted: z.boolean(),
  completed: z.boolean(),
  nativeTurnId: z.string().optional()
})

/** One original Agent, SID, queue and SDK; only the explicit business probe submits a turn. */
export async function createWorkBuddyLiveWorkflowProvider(
  directory: string
): Promise<WorkflowLaunchAcceptanceProvider> {
  const raw: unknown = JSON.parse(
    readFileSync(
      join(homedir(), '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'),
      'utf8'
    )
  )
  const identity = workBuddyCanaryIdentitySchema.parse(raw)
  const digest = createHash('sha256').update(identity.sessionId).digest('hex')
  const agentId = `workbuddy-test-${digest.slice(0, 20)}`
  const verifyExistingOutput = process.env.ORCA_N8N_WORKBUDDY_VERIFY_OUTPUT === '1'
  const initialJournalPath = join(identity.cwd, 'n8n-business-submission.json')
  const journalPath = verifyExistingOutput
    ? join(identity.cwd, 'n8n-business-output-verification.json')
    : initialJournalPath
  const artifactPath = join(identity.cwd, 'n8n-native-report-20261010.md')
  const content = '# Native n8n task\nWORKBUDDY_N8N_NATIVE_REPORT_20261010\n'
  const journal = existsSync(journalPath)
    ? journalSchema.parse(JSON.parse(readFileSync(journalPath, 'utf8')))
    : { nativeIdentityDigest: digest, submitted: false, completed: false }
  if (verifyExistingOutput) {
    const initial = journalSchema.parse(JSON.parse(readFileSync(initialJournalPath, 'utf8')))
    if (
      initial.nativeIdentityDigest !== digest ||
      !initial.completed ||
      !existsSync(artifactPath)
    ) {
      throw new Error('workbuddy_n8n_original_artifact_unconfirmed')
    }
  }
  if (
    journal.nativeIdentityDigest !== digest ||
    journal.submitted ||
    (!verifyExistingOutput && existsSync(artifactPath))
  ) {
    throw new Error('workbuddy_n8n_prior_submission_requires_reconciliation')
  }
  const priorArtifactSha256 = verifyExistingOutput
    ? createHash('sha256').update(readFileSync(artifactPath)).digest('hex')
    : null
  const original = createWorkBuddyDesktopAdapter({ requestTimeoutMs: 120_000 })
  const baseBinding = {
    agent: 'workbuddy',
    managedAgentId: agentId,
    sessionId: identity.sessionId,
    cwd: identity.cwd
  }
  let priorModel: string | undefined
  let selectedModel: string | undefined
  let selectionRestored = false
  let approvals = 0
  let approvalError: unknown
  let approvalWork = Promise.resolve()
  let submittedTurns = 0
  let closed = false
  let remove = () => {}
  try {
    const models = (await original.getSessionControls(baseBinding)).options.find(
      (option) => option.id === 'model'
    )?.kind
    if (models?.type !== 'select' || typeof models.currentValue !== 'string') {
      throw new Error('workbuddy_original_models_unavailable')
    }
    priorModel = models.currentValue
    selectedModel = models.choices.find((choice) => choice.label === 'Agent Gateway Auto')?.value
    if (!selectedModel) {
      throw new Error('workbuddy_configured_gateway_model_unavailable')
    }
    const binding = { ...baseBinding, model: selectedModel }
    remove = original.onEvent((event) => {
      if (!event.awaitingApproval || event.binding.sessionId !== binding.sessionId) {
        return
      }
      approvalWork = approvalWork
        .then(async () => {
          for (const approval of (await original.getSessionControls(binding)).approvals) {
            // Original WorkBuddy SDK exposes its one-time grant as optionId=allow.
            const once = approval.options.find((option) => option.id === 'allow')
            if (!approval.detail?.includes(artifactPath) || !once) {
              throw new Error('workbuddy_n8n_owned_artifact_approval_unidentified')
            }
            await original.respondSessionApproval(binding, approval.id, once.id)
            approvals++
          }
        })
        .catch(async (error: unknown) => {
          approvalError = error
          await original.abort(binding)
        })
    })
    const send = original.sendWithReceipt.bind(original)
    original.sendWithReceipt = async (target, text, options) => {
      let claimed = false
      const result = await send(target, text, {
        ...options,
        beforeSend: () => {
          options?.beforeSend?.()
          if (claimed) {
            return
          }
          if (journal.submitted) {
            throw new Error('workbuddy_n8n_duplicate_native_send_denied')
          }
          journal.submitted = true
          writeFileSync(journalPath, JSON.stringify(journal), { mode: 0o600 })
          submittedTurns++
          claimed = true
        }
      })
      journal.completed = true
      journal.nativeTurnId = result.turnId
      writeFileSync(journalPath, JSON.stringify(journal), { mode: 0o600 })
      return result
    }
    return {
      binding,
      agent: {
        id: agentId,
        system: 'workbuddy',
        displayName: 'Existing WorkBuddy test Agent',
        workspaceId: 'workbuddy-original-canary',
        workspacePath: identity.cwd,
        createdAt: '2026-10-10T00:00:00Z',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: identity.sessionId }
      },
      adapter: original,
      readOutput: () => readN8nNativeOutputHistory(binding, new Map([['workbuddy', original]])),
      source: workflowLaunchSource({
        agentId,
        workspaceId: 'workbuddy-original-canary',
        prompt: verifyExistingOutput
          ? `Read only ${artifactPath} and verify it contains WORKBUDDY_N8N_NATIVE_REPORT_20261010. ` +
            `Do not write or change any file. Reply only [WorkBuddy native report](${artifactPath}).`
          : `Create exactly one UTF-8 file ${artifactPath} containing exactly:\n` +
            `${content}\nDo not read or modify any other file. Use the original file-writing tool. ` +
            `After writing, reply only [WorkBuddy native report](${artifactPath}).`
      }),
      timeoutMs: 240_000,
      sends: () => submittedTurns,
      live: true,
      verify: async () => {
        await approvalWork
        if (approvalError) {
          throw new Error('workbuddy_n8n_native_approval_unconfirmed')
        }
        const bytes = readFileSync(artifactPath)
        if (
          priorArtifactSha256 &&
          createHash('sha256').update(bytes).digest('hex') !== priorArtifactSha256
        ) {
          throw new Error('workbuddy_n8n_existing_artifact_changed')
        }
        if (bytes.toString('utf8').trim() !== content.trim()) {
          throw new Error('workbuddy_n8n_native_artifact_content_mismatch')
        }
        return {
          artifactSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          evidence: {
            nativeIdentityDigest: digest,
            submittedTurns,
            approvals,
            artifactCreatedBy: 'original_workbuddy_native_task',
            verifyExistingOutput,
            priorArtifactSha256,
            originalAppDatabaseWrites: 0
          }
        }
      },
      close: async () => {
        if (closed) {
          return
        }
        closed = true
        await approvalWork
        remove()
        try {
          if (priorModel) {
            await original.setSessionControl(baseBinding, 'model', priorModel)
            selectionRestored =
              (await original.getSessionControls(baseBinding)).options.find(
                (option) => option.id === 'model'
              )?.kind.currentValue === priorModel
          }
        } finally {
          await original.close()
          writeFileSync(
            join(directory, 'workbuddy-native-provider-proof.json'),
            JSON.stringify(
              {
                nativeIdentityDigest: digest,
                submittedTurns,
                approvals,
                selectionRestored,
                nativeSessionCreated: false,
                originalAppDatabaseWrites: 0,
                processClosed: true,
                originalPromptCompleted: journal.completed
              },
              null,
              2
            ),
            { mode: 0o600 }
          )
        }
        if (!selectionRestored) {
          throw new Error('workbuddy_n8n_original_selection_restore_unconfirmed')
        }
      }
    }
  } catch (error) {
    remove()
    await original.close()
    throw error
  }
}
