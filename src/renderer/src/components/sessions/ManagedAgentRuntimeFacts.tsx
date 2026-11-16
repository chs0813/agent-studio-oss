import { accessCopy as copy } from '@/i18n/managed-agent-access-copy'
import type { NativeSessionRuntimeFacts } from '../../../../shared/native-session-runtime-facts'

export function ManagedAgentRuntimeFacts({
  facts,
  scope = 'private'
}: {
  facts?: NativeSessionRuntimeFacts | null
  scope?: 'private' | 'room'
}) {
  return (
    <div className="space-y-2 text-xs" data-agent-runtime-facts>
      {scope === 'private' && <h3 className="font-medium">{copy('runtimeTitle')}</h3>}
      {!facts ? (
        <p className="text-muted-foreground">{copy('unknown')}</p>
      ) : (
        <dl className="space-y-2">
          {[
            [copy('runtimeModel'), facts.model],
            [copy('runtimeProvider'), facts.modelProvider],
            [copy('runtimeApproval'), facts.approvalPolicy],
            [copy('runtimeSandbox'), facts.sandbox],
            [copy('runtimeSource'), `${facts.source} · ${facts.observedAt}`]
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt>{String(label)}</dt>
              <dd className="break-all font-mono text-muted-foreground">
                {value == null
                  ? copy('unknown')
                  : typeof value === 'string'
                    ? value
                    : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="text-muted-foreground">
        {copy(scope === 'room' ? 'roomRuntimeScope' : 'runtimeScope')}
      </p>
    </div>
  )
}
