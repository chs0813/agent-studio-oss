import { useManagedAgentDirectoryRegistry } from '../sessions/use-managed-agent-directory-registry'
import { AutomationsPageSurface } from './AutomationsPageSurface'
import { useAutomationsPageController } from './use-automations-page-controller'

export default function AutomationsPage(): React.JSX.Element {
  useManagedAgentDirectoryRegistry()
  const controller = useAutomationsPageController()
  return <AutomationsPageSurface controller={controller} />
}
