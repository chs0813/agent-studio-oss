import type { ReactNode } from 'react'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { hasCurrentBusinessToolContext } from './agent-chat-tool-scope'

export function BusinessToolContextGate({ children }: { children: ReactNode }): React.JSX.Element {
  const contextAvailable = useAppStore(hasCurrentBusinessToolContext)
  return contextAvailable ? (
    <>{children}</>
  ) : (
    <div className="space-y-2 p-4 text-sm" data-right-tool-context="unbound">
      <h2 className="font-medium">
        {translate('agentStudio.tools.contextTitle', 'Project tools')}
      </h2>
      <p className="text-muted-foreground">
        {translate(
          'agentStudio.tools.contextUnbound',
          'This selection has no verified project tool context. Conversation history remains available; files and Git tools are not loaded from a previous project.'
        )}
      </p>
    </div>
  )
}
