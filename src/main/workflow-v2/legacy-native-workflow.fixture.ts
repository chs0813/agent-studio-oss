import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'

/** Test compatibility only; all launch, execution and recovery use the production owner. */
export class LegacyNativeWorkflowFixture extends NativeWorkflowExecutionAuthority {
  constructor(
    deps: NativeWorkflowExecutionAuthorityDeps & {
      prepareManagedCodexSession?: (agentId: string) => Promise<string>
    }
  ) {
    super({
      ...deps,
      prepareAgentSession: deps.prepareAgentSession ?? deps.prepareManagedCodexSession
    })
  }
}
