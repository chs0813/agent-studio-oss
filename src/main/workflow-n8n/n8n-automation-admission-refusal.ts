import type { N8nAgentTaskIdentity } from './n8n-native-agent-task'

/** A native admission gate refused before resolving or sending to an Agent. No execution state is invented. */
export class N8nAutomationAdmissionRefusal extends Error {
  readonly admission: { state: 'rejected'; connectionId: string; identity: N8nAgentTaskIdentity }
  constructor(code: string, connectionId: string, identity: N8nAgentTaskIdentity) {
    super(code)
    this.admission = { state: 'rejected', connectionId, identity }
  }
}
