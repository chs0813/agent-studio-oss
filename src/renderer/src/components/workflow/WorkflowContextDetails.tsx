import type { ComponentProps } from 'react'
import { BusinessDetails } from '@/app-shell/business-details-slot'
import { WorkflowRunDetail } from './WorkflowRunDetail'

export function WorkflowContextDetails(
  props: ComponentProps<typeof WorkflowRunDetail>
): React.JSX.Element {
  return (
    <BusinessDetails>
      <section className="p-4" data-workflow-context-id={props.run?.workflowRunId ?? 'none'}>
        <WorkflowRunDetail {...props} />
      </section>
    </BusinessDetails>
  )
}
