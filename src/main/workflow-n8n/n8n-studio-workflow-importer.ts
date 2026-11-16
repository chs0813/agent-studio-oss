import { createHash } from 'node:crypto'
import {
  N8nStudioImportCreateSchema,
  N8nStudioImportPreviewSchema,
  type N8nStudioImportPreview
} from '../../shared/workflow-n8n-studio-import'
import { N8nWorkflowCreateSchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nEngineClient } from './n8n-engine-client'
import {
  convertStudioNativeLinearFlow,
  validateStudioNativeLinearFlow
} from './n8n-studio-flow-conversion'

/** Only imports inactive definitions. Existing native owners retain Agent admission and execution. */
export class N8nStudioWorkflowImporter {
  constructor(
    private readonly host: Pick<N8nNativeHost, 'status' | 'workflowAgents' | 'credentialForN8n'> &
      Partial<Pick<N8nNativeHost, 'ensureCallbackReady'>>,
    private readonly client: Pick<
      N8nEngineClient,
      'installNativeBridgeCredential' | 'createWorkflow'
    >,
    private readonly scope: { connectionId: string; engineConnectionId: string }
  ) {}

  preview(input: unknown): N8nStudioImportPreview {
    const request = N8nStudioImportPreviewSchema.parse(input)
    if (request.connectionId !== this.scope.connectionId) {
      throw new Error('n8n_studio_import_connection_changed')
    }
    const { definition, tasks, sourcePlanHash } = validateStudioNativeLinearFlow(
      JSON.parse(request.text)
    )
    const choices = this.host.workflowAgents()
    const agents = tasks.map(
      (task) => choices.find((value) => value.id === task.config.target.agentId) ?? null
    )
    const agent = agents[0] ?? null
    const bridge = this.host.status()
    return {
      ...this.scope,
      sourceHash: `sha256:${createHash('sha256').update(request.text).digest('hex')}`,
      sourcePlanHash,
      workflowId: definition.workflowId,
      version: definition.version,
      title: definition.title,
      agent,
      ...(tasks.length > 1 ? { agents } : {}),
      bridge,
      ready:
        agents.every((value) => !!value?.available) &&
        ((bridge.running && !!bridge.bridgeUrl) || bridge.canPrepare === true) &&
        bridge.capabilities.task &&
        bridge.capabilities.output &&
        bridge.capabilities.task
    }
  }

  async create(input: unknown) {
    const request = N8nStudioImportCreateSchema.parse(input)
    if (request.engineConnectionId !== this.scope.engineConnectionId) {
      throw new Error('n8n_studio_import_engine_changed')
    }
    let preview = this.preview({ connectionId: request.connectionId, text: request.text })
    if (request.sourceHash !== preview.sourceHash) {
      throw new Error('n8n_studio_import_source_changed')
    }
    if (!preview.ready) {
      throw new Error('n8n_studio_import_dependencies_unavailable')
    }
    await this.host.ensureCallbackReady?.()
    preview = this.preview({ connectionId: request.connectionId, text: request.text })
    const bridgeUrl = preview.bridge.bridgeUrl
    if (!preview.ready || !preview.bridge.running || !bridgeUrl) {
      throw new Error('n8n_studio_import_dependencies_unavailable')
    }
    const credential = await this.client.installNativeBridgeCredential(this.host.credentialForN8n())
    const current = this.preview({ connectionId: request.connectionId, text: request.text })
    if (
      !current.ready ||
      !current.bridge.running ||
      current.bridge.connectionId !== preview.bridge.connectionId ||
      current.bridge.bridgeUrl !== bridgeUrl
    ) {
      throw new Error('n8n_studio_import_dependencies_changed')
    }
    const { draft } = convertStudioNativeLinearFlow(JSON.parse(request.text), {
      url: bridgeUrl,
      credential: { kind: 'credential', id: credential.id, name: credential.name },
      engineConnectionId: this.scope.engineConnectionId
    })
    // Node notes are supported by the original n8n public create schema; top-level meta is not.
    const nodes = draft.nodes.map((node, index) =>
      index === 0
        ? {
            ...node,
            notesInFlow: false,
            notes: JSON.stringify({ ...draft.meta, sourceHash: preview.sourceHash })
          }
        : node
    )
    return this.client.createWorkflow(
      N8nWorkflowCreateSchema.parse({
        name: draft.name,
        nodes,
        connections: draft.connections,
        settings: draft.settings
      })
    )
  }
}
