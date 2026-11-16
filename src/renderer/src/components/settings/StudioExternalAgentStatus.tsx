import { useEffect, useState } from 'react'
import type { ExternalAgentReadiness } from '../../../../shared/studio-tools'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Badge } from '../ui/badge'

export function StudioExternalAgentStatus(): React.JSX.Element {
  const [readiness, setReadiness] = useState<ExternalAgentReadiness | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    setReadiness(null)
    const read = window.api.studioTools?.externalAgentStatus
    if (!read) {
      setError(
        translate('agentStudio.externalAgent.unsupported', '此执行宿主尚未提供外部 Agent 状态。')
      )
      setLoading(false)
      return
    }
    void read()
      .then((result) => {
        if (active) {
          setReadiness(result)
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [revision])
  const blockers = {
    webhook_credentials_missing: translate(
      'agentStudio.externalAgent.credentialsMissing',
      'Webhook 凭证尚未配置'
    ),
    callback_node_unconfigured: translate(
      'agentStudio.externalAgent.callbackMissing',
      '回调节点尚未配置'
    ),
    acl_unverified: translate('agentStudio.externalAgent.aclUnverified', '访问权限尚未核验')
  }
  return (
    <section className="space-y-4 rounded-lg border bg-background p-4" aria-label="Grok Bot">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">Grok Bot</h2>
        {readiness ? (
          <Badge variant="outline">
            {translate('agentStudio.externalAgent.disabled', '未启用')}
          </Badge>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          {translate('agentStudio.externalAgent.reload', '重新读取')}
        </Button>
      </header>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {translate('agentStudio.externalAgent.loading', '正在读取宿主配置状态…')}
        </p>
      ) : null}
      {readiness ? (
        <>
          <p className="text-sm">
            {translate('agentStudio.externalAgent.credentials', 'Webhook 凭证')}：
            {readiness.credentialsConfigured
              ? translate('agentStudio.externalAgent.configured', '已配置')
              : translate('agentStudio.externalAgent.notConfigured', '未配置')}
          </p>
          <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
            {readiness.blockers.map((blocker) => (
              <li key={blocker}>{blockers[blocker] ?? blocker}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.externalAgent.readOnly',
              '这里只读取配置就绪情况，不启动外部运行时或派发任务。凭证已配置不代表回调和访问权限已经验证。'
            )}
          </p>
        </>
      ) : null}
    </section>
  )
}
