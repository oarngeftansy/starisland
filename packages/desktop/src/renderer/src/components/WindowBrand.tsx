import { t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { useShortcutLabel } from '../keyboard-shortcuts'
import { MenuLayoutIcon } from './icons'

export function toggleSidebar(): void {
  setPreference('sidebarMenuCollapsed', !usePreferences.getState().sidebarMenuCollapsed)
}

// The app's name and the sidebar's switch, in the title bar beside the traffic lights. It stays
// put whether the sidebar shows or not, so the switch is always where it was.
export function WindowBrand() {
  const hidden = usePreferences((s) => s.sidebarMenuCollapsed)

  const shortcut = useShortcutLabel('toggle-sidebar')

  const label = hidden ? t('WindowBrand.expandSidebar') : t('WindowBrand.collapseSidebar')
  return (
    <div className="window-brand">
      <span className="window-brand-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
          <path d="M12 2L13.6 6.4L18 8L13.6 9.6L12 14L10.4 9.6L6 8L10.4 6.4L12 2Z" fill="#38bdf8" />
          <path d="M4.5 15.5L12 12L19.5 15.5L12 21.5L4.5 15.5Z" fill="#818cf8" fillOpacity="0.88" stroke="#c7d2fe" strokeWidth="1.2" strokeLinejoin="round" />
        </svg>
        <span>Starisland</span>
      </span>
      <button
        type="button"
        className="icon-button window-brand-toggle"
        aria-label={label}
        aria-pressed={!hidden}
        aria-controls="sidebar"
        data-tooltip={[label, shortcut].filter(Boolean).join(' · ')}
        data-tooltip-align="start"
        onClick={toggleSidebar}
      >
        <MenuLayoutIcon collapsed={hidden} />
      </button>
    </div>
  )
}
