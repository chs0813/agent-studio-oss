import whiteLogo from '../../../../resources/logo.svg'
import darkLogo from '../../../../resources/logo-dark.svg'
import { cn } from '@/lib/utils'

/** Decorative brand mark follows the application's selected theme. */
export function StudioLogo({ className }: { className?: string }): React.JSX.Element {
  return (
    <>
      <img src={darkLogo} alt="" aria-hidden className={cn(className, 'dark:hidden')} />
      <img src={whiteLogo} alt="" aria-hidden className={cn(className, 'hidden dark:block')} />
    </>
  )
}
