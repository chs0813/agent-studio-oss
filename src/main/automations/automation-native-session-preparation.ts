import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { Automation, AutomationRun } from '../../shared/automations-types'
import type { AutomationNativePreparation } from '../../shared/automation-native-preparation'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { prepareIsolatedNativeSession } from '../native-session/native-isolated-session-preparation'
import { N8nFrozenNativeBindingSchema } from '../workflow-n8n/n8n-frozen-native-binding'

const workspaceSchema = z
  .object({
    workspaceId: z.string().min(1),
    cwd: z.string().min(1),
    executionHostId: z.string().min(1)
  })
  .strict()
const preparationSchema = z
  .object({
    selection: z
      .object({
        projectId: z.string().min(1),
        workspaceMode: z.enum(['existing', 'new_per_run']),
        workspaceId: z.string().nullable(),
        baseBranch: z.string().nullable(),
        setupDecision: z.enum(['inherit', 'run', 'skip']).optional(),
        executionTargetType: z.enum(['local', 'ssh']),
        executionTargetId: z.string(),
        executionTargetGeneration: z.number().int().nonnegative().optional(),
        schedulerOwner: z.enum(['local_host_service', 'ssh_bridge', 'remote_host_service'])
      })
      .strict(),
    workspace: workspaceSchema.optional(),
    tasks: z
      .array(
        z
          .object({
            managedAgentId: z.string().min(1),
            binding: N8nFrozenNativeBindingSchema,
            creation: z
              .object({
                creationId: z.string().min(1),
                state: z.enum(['pending', 'creating', 'bound', 'ready']),
                sourceBinding: N8nFrozenNativeBindingSchema,
                executionWorkspace: workspaceSchema.optional(),
                setupPending: z.boolean().optional(),
                controls: z
                  .array(
                    z
                      .object({ id: z.string().min(1), value: z.union([z.string(), z.boolean()]) })
                      .strict()
                  )
                  .max(100)
                  .optional()
              })
              .strict()
          })
          .strict()
      )
      .max(100)
  })
  .strict()

type Workspace = z.infer<typeof workspaceSchema>
export type AutomationNativePreparationDependencies = {
  save: (runId: string, preparation: AutomationNativePreparation) => Promise<void>
  sourceBinding: (managedAgentId: string) => NativeSessionBinding | Promise<NativeSessionBinding>
  workspace: (
    automation: Automation,
    run: AutomationRun,
    existing?: Workspace
  ) => Promise<Workspace>
  waitForSetup?: (workspace: Workspace) => Promise<void>
  adapters: ReadonlyMap<string, NativeSessionAdapter>
}

/** Prepares metadata only; the original native queue owns provider execution. */
export async function prepareAutomationNativeSession(
  deps: AutomationNativePreparationDependencies,
  automation: Automation,
  run: AutomationRun,
  managedAgentId: string,
  assertCurrent: () => void
): Promise<NativeSessionBinding | undefined> {
  // Retained in-flight runs keep their accepted source/session contract; new runs opt in at creation.
  if (!run.nativePreparation) {
    return undefined
  }
  let preparation = preparationSchema.parse(run.nativePreparation)
  const snapshot = { ...automation, ...preparation.selection, runContext: run.runContext }
  const workspace = await deps.workspace(snapshot, run, preparation.workspace)
  assertCurrent()
  if (preparation.workspace && !isDeepStrictEqual(preparation.workspace, workspace)) {
    throw new Error('n8n_automation_workspace_changed')
  }
  const persist = async () => {
    assertCurrent()
    await deps.save(run.id, preparation)
    assertCurrent()
  }
  if (!preparation.workspace) {
    preparation = { ...preparation, workspace }
    await persist()
  }
  let target = preparation.tasks.find((value) => value.managedAgentId === managedAgentId)
  if (!target) {
    const binding = await deps.sourceBinding(managedAgentId)
    assertCurrent()
    if (binding.managedAgentId !== managedAgentId || !binding.sessionId || !binding.cwd) {
      throw new Error('n8n_automation_agent_binding_mismatch')
    }
    const source = N8nFrozenNativeBindingSchema.parse(binding)
    target = {
      managedAgentId: managedAgentId,
      binding: source,
      creation: {
        state: 'pending',
        sourceBinding: source,
        executionWorkspace: workspace,
        creationId: `automation-${createHash('sha256')
          .update(JSON.stringify([run.id, managedAgentId]))
          .digest('hex')}`
      }
    }
    preparation = { ...preparation, tasks: [...preparation.tasks, target] }
    preparation = preparationSchema.parse(preparation)
    await persist()
  }
  if (
    target.binding.managedAgentId !== managedAgentId ||
    target.creation.sourceBinding.managedAgentId !== managedAgentId ||
    !isDeepStrictEqual(target.creation.executionWorkspace, workspace)
  ) {
    throw new Error('n8n_automation_agent_binding_mismatch')
  }
  const adapter = deps.adapters.get(target.binding.agent)
  if (!adapter) {
    throw new Error('n8n_automation_native_creation_unavailable')
  }
  const result = await prepareIsolatedNativeSession({
    adapter,
    binding: target.binding,
    creation: target.creation,
    errorPrefix: 'n8n_automation_native',
    assertCurrent: () => {
      assertCurrent()
    },
    waitForSetup: deps.waitForSetup,
    isReservedSession: (binding) =>
      preparation.tasks.some(
        (value) =>
          value.binding.agent === binding.agent && value.binding.sessionId === binding.sessionId
      ),
    save: async (creation, binding) => {
      preparation = preparationSchema.parse({
        ...preparation,
        tasks: preparation.tasks.map((value) =>
          value.managedAgentId === managedAgentId ? { ...value, binding, creation } : value
        )
      })
      await persist()
    }
  })
  return result.binding
}
