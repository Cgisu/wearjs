/**
 * The plugin packages as the home page lists them; `slug` is the end of the
 * package name and the name of the page in `docs/plugins/`.
 */
export interface PluginLink {
  name: string
  icon: string
  slug: string
}

export const PLUGINS: PluginLink[] = [
  { name: 'Haptics', icon: 'vibrate', slug: 'haptics' },
  { name: 'Storage', icon: 'database', slug: 'storage' },
  { name: 'Health', icon: 'heart-pulse', slug: 'health' },
  { name: 'Motion', icon: 'move-3d', slug: 'motion' },
  { name: 'Location', icon: 'map-pin', slug: 'location' },
  { name: 'Notifications', icon: 'bell', slug: 'notifications' },
  { name: 'Widgets', icon: 'layout-template', slug: 'widgets' },
  { name: 'Sessions', icon: 'timer', slug: 'sessions' },
  { name: 'Speech', icon: 'mic', slug: 'speech' },
  { name: 'Buttons', icon: 'mouse-pointer-click', slug: 'buttons' },
  { name: 'Phone link', icon: 'smartphone', slug: 'phone-link' },
  { name: 'Secure storage', icon: 'lock', slug: 'secure-storage' },
  { name: 'Sign-in', icon: 'log-in', slug: 'sign-in' },
  { name: 'Attestation', icon: 'shield-check', slug: 'attestation' },
]
