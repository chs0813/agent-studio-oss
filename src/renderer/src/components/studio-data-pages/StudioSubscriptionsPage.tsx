import { studioSubscriptionTargetKey } from '../../../../shared/studio-subscriptions'
import { SubscriptionDecisionList } from './SubscriptionDecisionList'
import { lazy, Suspense, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { translate } from '@/i18n/i18n'
import type { RateLimitRuntimeTarget } from '../../../../shared/rate-limit-types'
import type { StudioSubscriptionSnapshot } from '../../../../shared/studio-subscriptions'
import { SubscriptionPool } from './SubscriptionPool'
import { SubscriptionRules } from './SubscriptionRules'
const Connections = lazy(() =>
  import('./SubscriptionAccountConnections').then((module) => ({
    default: module.SubscriptionAccountConnections
  }))
)
export function StudioSubscriptionsPage(): React.JSX.Element {
  const [target, setTarget] = useState<RateLimitRuntimeTarget>({ runtime: 'host', wslDistro: null })
  const [snapshot, setSnapshot] = useState<StudioSubscriptionSnapshot | null>(null)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [tab, setTab] = useState('accounts')
  const [saved, setSaved] = useState(false)
  const [connections, setConnections] = useState(false)
  const reload = () => setRevision((value) => value + 1)
  useEffect(() => {
    let active = true
    setLoading(true)
    setFailed(false)
    window.api.studioSubscriptions
      .read(target)
      .then((value) => {
        if (active) {
          setSnapshot(value)
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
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
  }, [target, revision])
  return (
    <section
      className="mx-auto w-full max-w-6xl space-y-5 p-5"
      data-studio-page="studio-subscriptions"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {translate('agentStudio.dataPages.subscriptions.title', 'Subscriptions and quota')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {translate(
              'agentStudio.dataPages.subscriptions.description',
              'Official subscriptions only. Unknown quota is never estimated from tokens; a query failure does not mean exhaustion.'
            )}
          </p>
        </div>
        <Button variant="outline" disabled={loading} onClick={reload}>
          {translate('agentStudio.dataPages.common.refresh', 'Refresh')}
        </Button>
      </header>
      {snapshot ? (
        <Select
          value={studioSubscriptionTargetKey(target)}
          onValueChange={(value) => {
            const found = snapshot.targets.find(
              (item) => studioSubscriptionTargetKey(item) === value
            )
            if (found) {
              setTarget(found)
            }
          }}
        >
          <SelectTrigger
            className="w-64"
            aria-label={translate(
              'agentStudio.dataPages.subscriptions.runtime',
              'Native account runtime'
            )}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {snapshot.targets.map((item) => (
              <SelectItem
                key={studioSubscriptionTargetKey(item)}
                value={studioSubscriptionTargetKey(item)}
              >
                {item.runtime === 'host'
                  ? translate('agentStudio.dataPages.subscriptions.host', 'Local host')
                  : item.wslDistro}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm">
          {translate('agentStudio.dataPages.subscriptions.saved', 'Rules saved')}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm">
          {translate(
            'agentStudio.dataPages.subscriptions.unavailable',
            'Could not read native subscription data. Retry to read the original owner.'
          )}
        </p>
      ) : loading ? (
        <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>
      ) : snapshot ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="accounts">
              {translate('agentStudio.dataPages.subscriptions.accounts', 'Account pools')}
            </TabsTrigger>
            <TabsTrigger value="rules">
              {translate(
                'agentStudio.dataPages.subscriptions.rules',
                'Rotation and recovery rules'
              )}
            </TabsTrigger>
            <TabsTrigger value="decisions">
              {translate('agentStudio.dataPages.subscriptions.decisions', 'Rotation history')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="accounts" className="space-y-4">
            <SubscriptionPool snapshot={snapshot} />
            <Button variant="outline" onClick={() => setConnections((value) => !value)}>
              {translate('agentStudio.dataPages.subscriptions.manage', 'Manage native accounts')}
            </Button>
            {connections ? (
              <Suspense
                fallback={<p>{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>}
              >
                <Connections />
              </Suspense>
            ) : null}
          </TabsContent>
          <TabsContent value="rules">
            <SubscriptionRules
              key={snapshot.observedAt}
              rules={snapshot.rules}
              onSaved={() => {
                setSaved(true)
                reload()
              }}
            />
          </TabsContent>
          <TabsContent value="decisions" className="space-y-3">
            <SubscriptionDecisionList
              events={snapshot.decisions}
              available={snapshot.decisionsAvailable}
            />
          </TabsContent>
        </Tabs>
      ) : null}
    </section>
  )
}
