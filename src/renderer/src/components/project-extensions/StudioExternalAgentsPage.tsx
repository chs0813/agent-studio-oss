import { translate } from '@/i18n/i18n'
import { StudioExternalAgentStatus } from '../settings/StudioExternalAgentStatus'

export default function StudioExternalAgentsPage(): React.JSX.Element {
  return (
    <div
      className="scrollbar-sleek min-h-0 min-w-0 flex-1 overflow-y-auto p-5"
      data-studio-external-agents
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-base font-semibold">
          {translate('agentStudio.externalAgent.title', '外部 Agent')}
        </h1>
        <StudioExternalAgentStatus />
      </div>
    </div>
  )
}
