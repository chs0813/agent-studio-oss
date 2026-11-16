import { useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { WorkflowDefinitionV2Record } from '../../../../shared/agent-studio/workflow-v2-types'

/** Original version/draft reads remain available until history consumers migrate. */
export function WorkflowRetainedDefinition({
  workflowId,
  publishedVersions
}: {
  workflowId: string | null
  publishedVersions: readonly number[]
}): React.JSX.Element | null {
  const [record, setRecord] = useState<WorkflowDefinitionV2Record | null>(null)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState<number | undefined>(undefined)
  useEffect(() => {
    let active = true
    setRecord(null)
    setFailed(false)
    if (workflowId) {
      void window.api.workflow
        .getV2({ workflowId, ...(version === undefined ? {} : { version }) })
        .then((source) => {
          if (active) {
            setRecord(source)
          }
        })
        .catch(() => {
          if (active) {
            setFailed(true)
          }
        })
    }
    return () => {
      active = false
    }
  }, [workflowId, version])
  if (failed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {translate(
          'agentStudio.n8nWorkflow.legacyReadFailed',
          'Unable to read the retained definition.'
        )}
      </p>
    )
  }
  if (!record) {
    return null
  }
  return (
    <details data-workflow-retained-definition>
      <summary className="cursor-pointer text-sm">
        {translate('agentStudio.n8nWorkflow.sourceVersion', '{{title}} · v{{version}}', {
          title: record.definition.title,
          version: record.definition.version
        })}
      </summary>
      <div className="mt-2">
        <Select
          value={version === undefined ? 'current' : String(version)}
          onValueChange={(value) => setVersion(value === 'current' ? undefined : Number(value))}
        >
          <SelectTrigger
            aria-label={translate('agentStudio.n8nWorkflow.version', 'Definition version')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="current">
              {translate(
                'agentStudio.n8nWorkflow.currentVersion',
                'Current draft or latest version'
              )}
            </SelectItem>
            {publishedVersions.map((item) => (
              <SelectItem key={item} value={String(item)}>
                {String(item)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <pre className="scrollbar-sleek mt-2 max-h-72 overflow-auto rounded-md border p-3 text-xs">
        {JSON.stringify(record.definition, null, 2)}
      </pre>
    </details>
  )
}
