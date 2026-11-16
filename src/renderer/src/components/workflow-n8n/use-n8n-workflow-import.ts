import { useCallback, useEffect, useRef, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  previewN8nWorkflowImport,
  type N8nImportPreview
} from '../../../../shared/workflow-n8n-import'
import {
  isStudioWorkflowImport,
  type N8nStudioImportPreview
} from '../../../../shared/workflow-n8n-studio-import'
import type { N8nEngineApi, N8nWorkflowSummary } from '../../../../shared/workflow-n8n-engine-types'

export type N8nImportApi = Pick<N8nEngineApi, 'getStatus' | 'createWorkflow' | 'studioImports'>
type Preview =
  | { kind: 'n8n'; value: N8nImportPreview }
  | { kind: 'studio'; value: N8nStudioImportPreview; text: string }

export function useN8nWorkflowImport(
  api: N8nImportApi,
  open: boolean,
  onImported: (workflow: N8nWorkflowSummary) => void,
  onOpenChange: (open: boolean) => void
) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sequence = useRef(0)
  const mounted = useMountedRef()
  const invalidate = useCallback(() => {
    sequence.current++
  }, [])
  useEffect(() => {
    invalidate()
    setPreview(null)
    setBusy(false)
    setError(null)
    return invalidate
  }, [api, open, invalidate])
  const current = (id: number) => mounted.current && sequence.current === id
  const read = async (file: File | undefined) => {
    const id = ++sequence.current
    setPreview(null)
    setError(null)
    if (!file) {
      return
    }
    setBusy(true)
    try {
      if (file.size > 2_000_000) {
        throw new Error('source_too_large')
      }
      const text = await file.text()
      let result: Preview
      if (isStudioWorkflowImport(text)) {
        const settings = (await api.getStatus()).settings
        if (!settings || !api.studioImports) {
          throw new Error('studio_import_unavailable')
        }
        result = {
          kind: 'studio',
          text,
          value: await api.studioImports.preview({ connectionId: settings.connectionId, text })
        }
      } else {
        result = { kind: 'n8n', value: previewN8nWorkflowImport(text) }
      }
      if (current(id)) {
        setPreview(result)
      }
    } catch (error) {
      if (current(id)) {
        setError(
          error instanceof Error && error.message.includes('n8n_studio_conversion_')
            ? translate(
                'agentStudio.n8nStudioImport.unsupported',
                'Studio import supports sequential fixed Agent tasks, human approval and a single attempt. Branches, bindings and approval deadlines cannot be imported yet.'
              )
            : translate(
                'agentStudio.n8nWorkflow.importInvalid',
                'This file cannot be imported. Check its format, supported Studio nodes and the current service connection.'
              )
        )
      }
    } finally {
      if (current(id)) {
        setBusy(false)
      }
    }
  }
  const refresh = async () => {
    if (busy || preview?.kind !== 'studio' || !api.studioImports) {
      return
    }
    const id = ++sequence.current
    setBusy(true)
    setError(null)
    // A refresh stays on the selected service; it never follows a newly configured connection.
    try {
      const value = await api.studioImports.preview({
        connectionId: preview.value.connectionId,
        text: preview.text
      })
      if (current(id)) {
        setPreview({ ...preview, value })
      }
    } catch {
      if (current(id)) {
        setPreview(null)
        setError(
          translate(
            'agentStudio.n8nWorkflow.importInvalid',
            'This file cannot be imported. Check its format, supported Studio nodes and the current service connection.'
          )
        )
      }
    } finally {
      if (current(id)) {
        setBusy(false)
      }
    }
  }
  const importWorkflow = async () => {
    if (busy || !preview || (preview.kind === 'studio' && !preview.value.ready)) {
      return
    }
    const id = ++sequence.current
    setBusy(true)
    setError(null)
    try {
      let saved: N8nWorkflowSummary
      if (preview.kind === 'studio') {
        if (!api.studioImports) {
          throw new Error('studio_import_unavailable')
        }
        saved = await api.studioImports.create({
          connectionId: preview.value.connectionId,
          engineConnectionId: preview.value.engineConnectionId,
          sourceHash: preview.value.sourceHash,
          text: preview.text
        })
      } else {
        saved = await api.createWorkflow(preview.value.workflow)
      }
      if (current(id)) {
        onImported(saved)
        onOpenChange(false)
      }
    } catch {
      if (current(id)) {
        setError(
          translate(
            'agentStudio.n8nWorkflow.importFailed',
            'Unable to confirm the import. Refresh the workflow list before retrying, and check the connection and dependencies.'
          )
        )
      }
    } finally {
      if (current(id)) {
        setBusy(false)
      }
    }
  }
  return { preview, busy, error, read, refresh, importWorkflow }
}
