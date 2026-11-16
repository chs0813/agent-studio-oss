import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import type { AgentInstanceEntry } from './agent-instance-projection'
import { registerNativeAgentName } from './native-agent-name-registration'
import { ManagedAgentNameEditor } from './ManagedAgentNameEditor'

export function AgentSessionRenameDialog({
  agent,
  onClose
}: {
  agent: AgentInstanceEntry
  onClose: () => void
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent data-agent-session-rename-dialog={agent.managed?.id ?? agent.id}>
        <DialogHeader>
          <DialogTitle>
            {copy('directoryName')}: {agent.title}
          </DialogTitle>
        </DialogHeader>
        <ManagedAgentNameEditor
          key={`${agent.id}:${agent.title}`}
          instance={agent.managed ?? { id: agent.id, displayName: agent.title }}
          saveName={agent.managed ? undefined : (name) => registerNativeAgentName(agent, name)}
          onSaved={onClose}
        />
      </DialogContent>
    </Dialog>
  )
}
