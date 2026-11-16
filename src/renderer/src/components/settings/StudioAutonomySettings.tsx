import { useEffect, useState } from 'react'
import {
  STUDIO_APPROVAL_KINDS,
  StudioApprovalApproverSchema,
  StudioApprovalModeSchema,
  isStudioRuntimeApprovalKind,
  isOperatorOnlyApprovalKind,
  type StudioApprovalPolicy
} from '../../../../shared/studio-approval-policy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { applyStudioApprovalPreset } from './studio-approval-presets'
import { StudioApprovalRuleFields } from './StudioApprovalRuleFields'

export function StudioAutonomySettings(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<ManagedAgentDirectorySnapshot | null>(null)
  const [policy, setPolicy] = useState<StudioApprovalPolicy>({ schemaVersion: 1, global: {} })
  const [busy, setBusy] = useState(false)
  const [editorSnapshot, setEditorSnapshot] = useState(0)
  const [error, setError] = useState<string | null>(null)
  function accept(next: ManagedAgentDirectorySnapshot): void {
    setEditorSnapshot((value) => value + 1)
    setSnapshot(next)
    setPolicy(next.approvalPolicy ?? { schemaVersion: 1, global: {} })
  }
  async function reload(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      accept(await window.api.managedAgents.getDirectory())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    let active = true
    void window.api.managedAgents
      .getDirectory()
      .then((next) => {
        if (active) {
          accept(next)
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      active = false
    }
  }, [])
  async function save(): Promise<void> {
    if (!snapshot || !window.api.managedAgents.saveApprovalPolicy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      accept(
        await window.api.managedAgents.saveApprovalPolicy({
          expectedRevision: snapshot.revision,
          policy
        })
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {translate(
          'agentStudio.autonomy.owner',
          '策略写入组织与审批系统。岗位覆盖和原负责人安全边界继续生效；额度恢复与运行巡检仍在运行参数中配置。'
        )}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy || !snapshot}
          onClick={() => setPolicy(applyStudioApprovalPreset(policy, 'conservative'))}
        >
          {translate('agentStudio.autonomy.conservative', '保守：由我批准')}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !snapshot}
          onClick={() => setPolicy(applyStudioApprovalPreset(policy, 'balanced'))}
        >
          {translate('agentStudio.autonomy.balanced', '平衡：优先上级批准')}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !snapshot}
          onClick={() => setPolicy(applyStudioApprovalPreset(policy, 'delegated'))}
        >
          {translate('agentStudio.autonomy.delegated', '授权：敏感事项我批')}
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => {
            void reload()
          }}
        >
          {translate('agentStudio.autonomy.reload', '重新读取')}
        </Button>
        <Button
          disabled={busy || !snapshot || !window.api.managedAgents.saveApprovalPolicy}
          onClick={() => {
            void save()
          }}
        >
          {translate('agentStudio.autonomy.save', '保存策略')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.autonomy.presetHint',
          '花钱、发布、不可逆和隐私事项始终由用户批准，恢复项按汇报线处理。选择预设后，点击保存才生效。'
        )}
      </p>
      {STUDIO_APPROVAL_KINDS.filter(
        (kind) => !isStudioRuntimeApprovalKind(kind) && kind !== 'claude_ai_connectors'
      ).map((kind) => (
        <div key={kind} className="border-b py-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm">{translate(`agentStudio.autonomy.kind.${kind}`, kind)}</span>
            <Select
              disabled={busy || !snapshot}
              value={policy.global[kind]?.mode ?? 'inherit'}
              onValueChange={(value) => {
                if (value === 'inherit') {
                  const global = { ...policy.global }
                  delete global[kind]
                  setPolicy({ ...policy, global })
                  return
                }
                const parsed = StudioApprovalModeSchema.safeParse(value)
                if (parsed.success) {
                  setPolicy({
                    ...policy,
                    global: {
                      ...policy.global,
                      [kind]: { ...policy.global[kind], mode: parsed.data }
                    }
                  })
                }
              }}
            >
              <SelectTrigger className="w-48" aria-label={kind}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="inherit">
                  {translate('agentStudio.autonomy.inherit', '继承原负责人规则')}
                </SelectItem>
                <SelectItem value="auto" disabled={isOperatorOnlyApprovalKind(kind)}>
                  {translate('agentStudio.autonomy.auto', '自动')}
                </SelectItem>
                <SelectItem value="superior" disabled={isOperatorOnlyApprovalKind(kind)}>
                  {translate('agentStudio.autonomy.superior', '上级批准')}
                </SelectItem>
                <SelectItem value="operator">
                  {translate('agentStudio.autonomy.operator', '我批准')}
                </SelectItem>
                <SelectItem value="forbidden">
                  {translate('agentStudio.autonomy.forbidden', '禁止')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {policy.global[kind]?.mode === 'superior' ? (
            <div className="mt-1 flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span>{translate('agentStudio.autonomy.approver', '谁来批')}</span>
              <Select
                disabled={busy || !snapshot}
                value={policy.global[kind]?.approver ?? 'superior'}
                onValueChange={(value) => {
                  const parsed = StudioApprovalApproverSchema.safeParse(value)
                  if (parsed.success) {
                    setPolicy({
                      ...policy,
                      global: {
                        ...policy.global,
                        [kind]: { ...policy.global[kind], mode: 'superior', approver: parsed.data }
                      }
                    })
                  }
                }}
              >
                <SelectTrigger
                  className="w-48"
                  aria-label={translate('agentStudio.autonomy.approverFor', '{{kind}} 审批人', {
                    kind
                  })}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="superior" disabled={isOperatorOnlyApprovalKind(kind)}>
                    {translate('agentStudio.autonomy.approverSuperior', '直属上级（部门经理）')}
                  </SelectItem>
                  <SelectItem value="chief">
                    {translate('agentStudio.autonomy.approverChief', '总管（CEO）')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {policy.global[kind] ? (
            <StudioApprovalRuleFields
              key={editorSnapshot}
              kind={kind}
              rule={policy.global[kind]}
              disabled={busy || !snapshot}
              onChange={(rule) =>
                setPolicy({ ...policy, global: { ...policy.global, [kind]: rule } })
              }
            />
          ) : null}
        </div>
      ))}
    </div>
  )
}
