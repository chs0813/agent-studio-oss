import type { FeishuSupportService } from './feishu-support-service'
import type { FeishuSupportSessionTools } from './feishu-support-tool'

let service: FeishuSupportService | null = null

export function feishuSupport(): FeishuSupportService | null {
  return service
}

export function setFeishuSupport(next: FeishuSupportService | null): void {
  service = next
}

/** Delegates to the running service, so session tools composed earlier see bots added later. */
export const feishuSupportSessionTools: FeishuSupportSessionTools = {
  hasBot: (agentId) => service?.hasBot(agentId) ?? false,
  send: (agentId, input) => {
    if (!service) {
      throw new Error('feishu_support_unavailable')
    }
    return service.send(agentId, input)
  }
}
