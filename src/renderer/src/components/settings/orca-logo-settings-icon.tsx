import { createElement } from 'react'
import type { LucideProps } from 'lucide-react'
import { StudioLogo } from '@/components/StudioLogo'
import { cn } from '@/lib/utils'

export function OrcaLogoSettingsIcon({ className }: LucideProps): React.JSX.Element {
  return createElement(StudioLogo, {
    className: cn('object-contain', className)
  })
}
