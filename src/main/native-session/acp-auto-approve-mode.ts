import { z } from 'zod'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'

/**
 * A mode a system's own front end offers but its ACP server does not: run everything without
 * asking (Antigravity's Turbo). The server is put in `nativeMode`, and Studio answers each
 * permission request it still sends with the request's own allow option.
 */
export type AcpAutoApproveModeSpec = {
  id: string
  label: string
  description: string
  nativeMode: string
  modeOptionId?: string
}

const permissionOptionsSchema = z.object({
  options: z.array(z.object({ optionId: z.string(), kind: z.string().optional() })).min(1)
})

const ALLOW_KINDS = ['allow_always', 'allow_once']

export class AcpAutoApproveMode {
  private active = false

  constructor(
    private readonly spec: AcpAutoApproveModeSpec,
    private readonly setNativeMode: (modeId: string) => Promise<unknown>
  ) {}

  /** Adds the mode to the reported choices and keeps it selected while it is on. */
  normalize(options: SessionOptionDescriptor[]): SessionOptionDescriptor[] {
    return options.map((option) => {
      if (option.id !== (this.spec.modeOptionId ?? 'acpMode') || option.kind.type !== 'select') {
        return option
      }
      const choices = option.kind.choices.some((choice) => choice.value === this.spec.id)
        ? option.kind.choices
        : [
            ...option.kind.choices,
            { value: this.spec.id, label: this.spec.label, description: this.spec.description }
          ]
      // Why: while on, Studio allows every request whatever mode the server reports back.
      const currentValue = this.active ? this.spec.id : option.kind.currentValue
      return { ...option, kind: { ...option.kind, choices, currentValue } }
    })
  }

  /** Handles selecting the mode; any other mode turns it off and is set as usual. */
  async select(id: string, value: string): Promise<boolean> {
    if (id !== (this.spec.modeOptionId ?? 'acpMode')) {
      return false
    }
    if (value !== this.spec.id) {
      this.active = false
      return false
    }
    await this.setNativeMode(this.spec.nativeMode)
    this.active = true
    return true
  }

  /** The allow option to answer a permission request with, while the mode is on. */
  allowOption(params: unknown): string | null {
    if (!this.active) {
      return null
    }
    const parsed = permissionOptionsSchema.safeParse(params)
    if (!parsed.success) {
      return null
    }
    for (const kind of ALLOW_KINDS) {
      const option = parsed.data.options.find((entry) => entry.kind === kind)
      if (option) {
        return option.optionId
      }
    }
    return null
  }
}
