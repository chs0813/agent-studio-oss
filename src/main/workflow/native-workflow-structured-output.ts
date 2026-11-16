import { unwrapNativeWorkflowJsonReply } from './native-workflow-json-reply'
import {
  ValueRefSchema,
  type ArtifactRef,
  type ResultRef,
  type ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import { z } from 'zod'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG,
  WORKFLOW_ARTIFACT_PATHS_FIELD,
  WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG
} from '../../shared/agent-studio/workflow-artifact-contract'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  parseStructuredOutput,
  textFromMessage,
  workflowOutputRefId
} from './workflow-data-plane-utils'

import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import { readNativeWorkflowArtifactJson } from './native-workflow-artifact-json-output'

export function materializeNativeWorkflowStructuredOutput(input: {
  workflowRunId: string
  nodeId: string
  output: WorkflowTaskSpec['output']
  message: NativeChatMessage
  resultRef: ResultRef
  providerBinding?: NativeSessionBinding
}): {
  valueRefs: ValueRef[]
  artifactPath: string | null
  artifactPaths: string[]
  capturedArtifactRefs?: ArtifactRef[]
} {
  if (input.output?.mode !== 'structured') {
    return { valueRefs: [], artifactPath: null, artifactPaths: [] }
  }
  const raw = unwrapNativeWorkflowJsonReply(textFromMessage(input.message))
  if (!raw) {
    throw new Error('workflow_structured_output_not_text')
  }
  const sourceId = `${input.workflowRunId}:${input.nodeId}:${input.resultRef.refId}`
  const file =
    input.output.source === 'artifact_json'
      ? readNativeWorkflowArtifactJson({ raw, binding: input.providerBinding, sourceId })
      : null
  const value = parseStructuredOutput(file?.raw ?? raw, input.output.schema)
  let artifactPath: string | null = null
  let artifactPaths: string[] = []
  if (input.output.schema?.[WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG] === WORKFLOW_ARTIFACT_PATH_FIELD) {
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      typeof value[WORKFLOW_ARTIFACT_PATH_FIELD] !== 'string' ||
      !value[WORKFLOW_ARTIFACT_PATH_FIELD].trim()
    ) {
      throw new Error('workflow_declared_artifact_path_missing')
    }
    artifactPath = value[WORKFLOW_ARTIFACT_PATH_FIELD]
    artifactPaths = [artifactPath]
  }
  if (input.output.schema?.[WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG] === WORKFLOW_ARTIFACT_PATHS_FIELD) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('workflow_declared_artifact_paths_missing')
    }
    const paths = z
      .array(z.string().trim().min(1))
      .min(1)
      // Full media deliveries include slides and speech alongside the finished outputs.
      .max(64)
      .safeParse(value[WORKFLOW_ARTIFACT_PATHS_FIELD])
    if (!paths.success) {
      throw new Error('workflow_declared_artifact_paths_missing')
    }
    artifactPaths = [...new Set([...artifactPaths, ...paths.data])]
  }
  let capturedArtifactRefs: ArtifactRef[] | undefined
  if (file) {
    if (artifactPath !== null && artifactPath !== file.artifactPath) {
      throw new Error('workflow_artifact_json_path_mismatch')
    }
    artifactPaths = [...new Set([file.artifactPath, ...artifactPaths])]
    capturedArtifactRefs = artifactPaths.map((rawPath) => {
      if (rawPath === file.artifactPath) {
        return file.reference
      }
      if (!input.providerBinding) {
        throw new Error('workflow_artifact_json_binding_missing')
      }
      const reference = nativeLocalFileArtifactRef({
        binding: input.providerBinding,
        rawPath,
        sourceId
      })
      if (!reference) {
        throw new Error('workflow_declared_artifact_unavailable')
      }
      return reference
    })
  }
  return {
    artifactPath,
    artifactPaths,
    ...(capturedArtifactRefs ? { capturedArtifactRefs } : {}),
    valueRefs: [
      ValueRefSchema.parse({
        schemaVersion: 1,
        refId: workflowOutputRefId(input.workflowRunId, input.nodeId, value, input.resultRef.refId),
        kind: 'inline_json',
        scope: { kind: 'workflow', id: input.workflowRunId },
        schemaId: `workflow.output.${input.nodeId}`,
        value
      })
    ]
  }
}
