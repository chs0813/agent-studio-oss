import React, { useContext } from 'react'

export type NavigationRailPresentation = {
  compact: boolean
  tooltipAvailable: boolean
  onNavigate?: () => void
}

export const NavigationRailPresentationContext = React.createContext<NavigationRailPresentation>({
  compact: false,
  tooltipAvailable: false
})

export function useNavigationRailPresentation(): NavigationRailPresentation {
  return useContext(NavigationRailPresentationContext)
}
