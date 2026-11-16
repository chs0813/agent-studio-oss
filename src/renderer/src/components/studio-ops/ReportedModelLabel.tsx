import { translate } from '@/i18n/i18n'

export function ReportedModelLabel({ model, at }: { model: string; at: string }) {
  return (
    <span className="break-all text-xs text-muted-foreground" title={new Date(at).toLocaleString()}>
      {translate('agentStudio.usage.lastResponseModel', 'Last response model')}: {model}
    </span>
  )
}
