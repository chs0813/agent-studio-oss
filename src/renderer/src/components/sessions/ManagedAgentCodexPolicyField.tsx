import { nativePolicyCopy as copy } from '@/i18n/managed-agent-native-policy-copy'

export function ManagedAgentCodexPolicyField({
  value,
  onChange
}: {
  value: 'read-only' | undefined
  onChange: (value: 'read-only' | undefined) => void
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{copy('title')}</span>
      <select
        aria-label={copy('title')}
        data-create-agent-codex-policy
        value={value ?? 'native'}
        onChange={(event) => onChange(event.target.value === 'read-only' ? 'read-only' : undefined)}
        className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <option value="native">{copy('native')}</option>
        <option value="read-only">{copy('readonly')}</option>
      </select>
      <span className="text-xs text-muted-foreground">{copy('help')}</span>
    </label>
  )
}
