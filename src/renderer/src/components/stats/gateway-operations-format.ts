import { getIntlLocale, translate } from '@/i18n/i18n'

export function formatGatewayTimestamp(value: number | null | undefined): string {
  return value == null || value <= 0
    ? translate('operations.dashboard.unknown', 'Unknown')
    : new Date(value).toLocaleString(getIntlLocale())
}
