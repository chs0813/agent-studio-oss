import { imageOperationRequestSchema } from '../../src/shared/media/image-operations'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { runProcess } from '../../src/shared/child-process/run-process'
import {
  forceTerminateProcessTree,
  signalProcessTree
} from '../../src/shared/child-process/process-tree-termination'
import type { NativeSessionChildProcess } from '../../src/main/native-session/native-session-process'
import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import { readN8nNativeOutputHistory } from '../../src/main/workflow-n8n/n8n-native-output-history'
import { workflowLaunchSource } from '../../src/main/workflow-n8n/n8n-workflow-launch.fixture'
import type { WorkflowLaunchAcceptanceProvider } from '../../src/main/workflow-n8n/n8n-workflow-launch-provider.fixture'
import { createReviewCanaryCodexAdapter } from './native-workflow-review-canary-codex'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import { EaselNativeExportTools } from '../../src/main/media/easel-native-export-tools'
import {
  easelContentReadSchema,
  easelContentWriteSchema
} from '../../src/shared/media/easel-content-requests'
import { createEaselContentOperations } from '../../src/main/media/easel-content-operations'
import { createEaselImageOperations } from '../../src/main/media/easel-image-operations'
import { canonicalDirectory } from '../../src/main/room-v2/room-v2-native-owner-paths'
import type { PluginPanelActionOutcome } from '../../src/shared/plugins/plugin-panel-bridge'

import { readAcceptanceAssetReferences } from './easel-asset-acceptance-reference-reader'
import { nativeContentWitness } from './easel-native-content-witness'
import * as easelLiveScenario from './n8n-easel-live-scenario-input'
import {
  easelScenarioEvidenceSchema,
  easelRecipeScenarioEvidenceSchema
} from './easel-scenario-artifact-evidence'

/** Reuse a real dedicated identity; only its isolated session/workspace are new. */
export async function createEaselLiveWorkflowProvider(
  directory: string
): Promise<WorkflowLaunchAcceptanceProvider> {
  const input = easelLiveScenario.easelLiveWorkflowInputSchema.parse(process.env)
  const originalProfile = readFileSync(input.ORCA_N8N_EASEL_AGENT_PROFILE)
  const hash = (body: Uint8Array) => createHash('sha256').update(body).digest('hex')
  const originalProfileHash = hash(originalProfile)
  const profile = z
    .object({
      managedAgentInstances: z.array(
        z.object({
          id: z.string(),
          system: z.string(),
          displayName: z.string(),
          createdAt: z.string(),
          codexSandboxMode: z.string().optional()
        })
      )
    })
    .parse(JSON.parse(originalProfile.toString()))
  const existing = profile.managedAgentInstances.find(
    (agent) => agent.id === input.ORCA_N8N_EASEL_AGENT_ID
  )
  if (!existing || existing.system !== 'codex' || existing.codexSandboxMode === 'read-only') {
    throw new Error('existing_easel_write_test_agent_required')
  }
  const runScenario = async (action: 'prepare' | 'verify') => {
    const result = await runProcess({
      program: 'bun',
      args: [
        '--eval',
        easelLiveScenario.scenarioProgram,
        input.ORCA_N8N_EASEL_SOURCE_ROOT,
        input.ORCA_N8N_LIVE_EASEL_SCENARIO,
        action,
        directory
      ],
      cwd: input.ORCA_N8N_EASEL_SOURCE_ROOT,
      timeoutMs: 60_000,
      maxOutputBytes: 256 * 1024
    })
    if (result.code !== 0) {
      throw new Error(`easel_source_${action}_failed:${result.stderr}`)
    }
    return JSON.parse(result.stdout)
  }
  const prepared = z.object({ prompt: z.string().min(1) }).parse(await runScenario('prepare'))
  const originalInputHash = hash(readFileSync(join(directory, 'input.png')))
  const children: NativeSessionChildProcess[] = []
  let agent: ManagedAgentInstance = {
    id: existing.id,
    system: 'codex',
    displayName: existing.displayName,
    createdAt: existing.createdAt,
    lastOpenedAt: new Date().toISOString(),
    workspaceId: 'global-floating-terminal',
    workspacePath: directory,
    tabId: null
  }
  const moduleOptions = {
    bundleRoot: join(
      input.ORCA_N8N_EASEL_SOURCE_ROOT,
      'resources/plugins/launch/agent-studio.easel'
    ),
    python: process.env.ORCA_MEDIA_PYTHON,
    resolveContext: async () => ({ path: directory, executionHostId: 'local' as const }),
    chooseFiles: async () => [],
    retainedAssetPaths: readAcceptanceAssetReferences
  }
  const content = createEaselContentOperations(moduleOptions)
  const images = createEaselImageOperations(moduleOptions)
  const exportsOwner = new EaselNativeExportTools({
    available: () =>
      [
        'fullproduction',
        'recipes',
        'assets',
        'assetarchive',
        'assetdates',
        'profiles',
        'calendarlog',
        'publishlog',
        'information',
        'imageediting',
        'charts',
        'novels',
        'memes',
        'writingvoice',
        'videoarticle',
        'paperprobe',
        'paperhostprobe'
      ].includes(input.ORCA_N8N_LIVE_EASEL_SCENARIO),
    getAgent: (id) => (id === agent.id ? agent : undefined),
    resolveContext: async (selector) =>
      selector === `path:${canonicalDirectory(directory)}`
        ? { path: directory, executionHostId: 'local' }
        : null,
    convert: async (request): Promise<PluginPanelActionOutcome> => {
      const imageRequest = imageOperationRequestSchema.safeParse(request)
      if (imageRequest.success) {
        const result = await images(imageRequest.data)
        appendFileSync(
          join(directory, 'easel-host-tools.jsonl'),
          `${JSON.stringify({ operation: request.operation, kind: 'image', path: result.path, ...(request.operation === 'meme' ? { imageRequest: imageRequest.data, imageResult: result } : {}) })}\n`
        )
        return { ok: true, value: result }
      }
      let result
      try {
        result = await content.execute(
          z.union([easelContentReadSchema, easelContentWriteSchema]).parse(request)
        )
      } catch (error) {
        appendFileSync(
          join(directory, 'easel-host-failures.jsonl'),
          `${JSON.stringify({
            operation: request.operation,
            error:
              error instanceof Error ? error.message.slice(0, 1600) : 'content_execution_failed'
          })}\n`
        )
        throw error
      }
      appendFileSync(
        join(directory, 'easel-host-tools.jsonl'),
        `${JSON.stringify({
          operation: request.operation,
          kind: result.value.kind,
          artifacts: 'artifacts' in result.value ? result.value.artifacts : [],
          ...nativeContentWitness(request, result.value, input.ORCA_N8N_LIVE_EASEL_SCENARIO)
        })}\n`
      )
      return { ok: true, value: result }
    }
  })
  const original = await createReviewCanaryCodexAdapter({
    directory,
    model: null,
    workspaceWrite: true,
    ownedProcessGroup: true,
    onSpawn: (child) => children.push(child),
    resolveTools: (binding) => exportsOwner.resolve(binding)
  })
  let closing: Promise<void> | undefined
  const close = () => {
    closing ??= (async () => {
      exportsOwner.dispose()
      for (const child of children) {
        await signalProcessTree(child, 'SIGTERM')
        await new Promise((resolve) => setTimeout(resolve, 250))
        if (!(await forceTerminateProcessTree(child))) {
          throw new Error('easel_provider_cleanup_unverifiable')
        }
      }
      await original.close()
    })()
    return closing
  }
  let sends = 0
  try {
    const session = await original.createSession({
      agent: 'codex',
      managedAgentId: existing.id,
      sessionId: '',
      cwd: directory
    })
    const binding = {
      agent: 'codex',
      managedAgentId: existing.id,
      sessionId: session.runtimeSessionId,
      cwd: directory
    }
    agent = {
      ...agent,
      providerSession: { key: 'session_id', id: binding.sessionId },
      providerSessionLifecycle: 'durable'
    }
    const adapter: NativeSessionAdapter = {
      capabilities: original.capabilities,
      resume: (target, tools) => original.resume(target, tools),
      send: (target, text, options) => {
        sends++
        return original.send(target, text, options)
      },
      abort: (target) => original.abort(target),
      close,
      onEvent: (listener) => original.onEvent(listener)
    }
    return {
      binding,
      agent,
      adapter,
      live: true,
      timeoutMs: easelLiveScenario.getObservationTimeoutMs(input.ORCA_N8N_LIVE_EASEL_SCENARIO),
      source: workflowLaunchSource({
        agentId: existing.id,
        prompt: prepared.prompt,
        workspaceId: agent.workspaceId
      }),
      sends: () => sends,
      readOutput: () => readN8nNativeOutputHistory(binding, new Map([['codex', original]])),
      verify: async () => {
        const hasRecipeArtifacts = [
          'recipes',
          'reusable',
          'assets',
          'assetarchive',
          'assetdates',
          'profiles',
          'calendarlog',
          'publishlog',
          'information',
          'imageediting',
          'charts',
          'novels',
          'memes',
          'writingvoice',
          'videoarticle',
          'paperprobe',
          'paperhostprobe'
        ].includes(input.ORCA_N8N_LIVE_EASEL_SCENARIO)
        const evidence = (
          hasRecipeArtifacts ? easelRecipeScenarioEvidenceSchema : easelScenarioEvidenceSchema
        ).parse(await runScenario('verify'))
        if (
          hash(readFileSync(input.ORCA_N8N_EASEL_AGENT_PROFILE)) !== originalProfileHash ||
          hash(readFileSync(join(directory, 'input.png'))) !== originalInputHash
        ) {
          throw new Error('easel_original_profile_or_input_changed')
        }
        return {
          artifactSha256: `sha256:${evidence.generatedSha256}`,
          additionalArtifactSha256: [
            `sha256:${hash(
              readFileSync(
                join(
                  directory,
                  hasRecipeArtifacts
                    ? z.object({ metadataPath: z.string().min(1) }).parse(evidence).metadataPath
                    : 'module-result.json'
                )
              )
            )}`,
            ...(hasRecipeArtifacts
              ? z
                  .object({
                    artifacts: z.array(z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }))
                  })
                  .parse(evidence)
                  .artifacts.map((artifact) => `sha256:${artifact.sha256}`)
              : [])
          ],
          evidence
        }
      },
      close
    }
  } catch (error) {
    await close()
    throw error
  }
}
