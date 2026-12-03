// Compare mode of the preview page: the same payload drawn with both skins.
// No DOM access here, so it runs in Node and in tests.
import type { RenderPayload } from '@wearjs/ui'
import { DEVICE_SIZES, defaultSize } from './devices'
import type { DeviceSizeName, Skin } from './devices'
import type { PreviewHandle } from './dom'

/** The other skin. */
export const otherSkin = (skin: Skin): Skin => (skin === 'watchos' ? 'wearos' : 'watchos')

/** The skin a size id belongs to, by its prefix (`watchos-45`, `wearos-small`). */
export const skinOfSize = (size: DeviceSizeName): Skin =>
  size.startsWith('wearos-') ? 'wearos' : 'watchos'

/** A size per skin: what each frame of compare mode is drawn at. */
export type SkinSizes = Readonly<Record<Skin, DeviceSizeName>>

const isSize = (value: unknown): value is DeviceSizeName =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DEVICE_SIZES, value)

/**
 * The size per skin from a stored value, falling back to the current size
 * where it belongs to that skin and to the skin's default otherwise. A stored
 * size of the wrong skin is dropped.
 */
export const initialSizes = (stored: unknown, current: DeviceSizeName): SkinSizes => {
  const saved =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  const pick = (skin: Skin): DeviceSizeName => {
    const value = saved[skin]
    if (isSize(value) && skinOfSize(value) === skin) {
      return value
    }
    return skinOfSize(current) === skin ? current : defaultSize(skin)
  }
  return { watchos: pick('watchos'), wearos: pick('wearos') }
}

/** A size choice is remembered for the skin it belongs to. */
export const withSize = (sizes: SkinSizes, size: DeviceSizeName): SkinSizes => ({
  ...sizes,
  [skinOfSize(size)]: size,
})

/** What each frame shows: the chosen skin first, the other skin second. */
export const comparePanes = (
  skin: Skin,
  sizes: SkinSizes,
): readonly [{ skin: Skin; size: DeviceSizeName }, { skin: Skin; size: DeviceSizeName }] => [
  { skin, size: sizes[skin] },
  { skin: otherSkin(skin), size: sizes[otherSkin(skin)] },
]

/** Caption under a frame in compare mode. */
export const paneCaption = (pane: { skin: Skin; size: DeviceSizeName }): string =>
  `${pane.skin === 'watchos' ? 'watchOS' : 'Wear OS'} · ${pane.size}`

/** Where the compare choice is kept: the inspector's storage, or the page's own. */
export interface PageStorage {
  get(key: string): string | null
  set(key: string, value: string): void
}

export const COMPARE_KEY = 'preview.compare'

/** The stored choice; an explicit option wins, anything unreadable is off. */
export const readCompare = (storage: PageStorage, option?: boolean): boolean => {
  if (typeof option === 'boolean') {
    return option
  }
  try {
    return storage.get(COMPARE_KEY) === 'on'
  } catch {
    return false
  }
}

export const writeCompare = (storage: PageStorage, on: boolean): void => {
  try {
    storage.set(COMPARE_KEY, on ? 'on' : 'off')
  } catch {
    // The choice then lasts for this page load only.
  }
}

/** A preview handle that also draws into a second preview while compare mode is on. */
export interface PairedPreview extends PreviewHandle {
  /** Turn the second preview on (it draws the last payload at once) or off. */
  setCompare(on: boolean): void
  readonly comparing: boolean
}

/**
 * Pair two previews behind one handle. Payloads, highlights and the picker go
 * to both while compare mode is on; actions come from either. Options apply to
 * the primary only: the page sets each frame's skin and size itself.
 */
export const pairPreviews = (primary: PreviewHandle, secondary: PreviewHandle): PairedPreview => {
  let comparing = false
  let last: RenderPayload | undefined
  let highlighted: string | null = null
  return {
    get comparing() {
      return comparing
    },
    render(payload) {
      last = payload
      primary.render(payload)
      if (comparing) {
        secondary.render(payload)
      }
    },
    onAction(listener) {
      const stopPrimary = primary.onAction(listener)
      const stopSecondary = secondary.onAction(listener)
      return () => {
        stopPrimary()
        stopSecondary()
      }
    },
    setOptions(options) {
      primary.setOptions(options)
    },
    highlight(path) {
      highlighted = path
      primary.highlight(path)
      secondary.highlight(comparing ? path : null)
    },
    setPicker(listener, onCancel) {
      // The primary goes last: arming a picker moves the keyboard focus to it.
      secondary.setPicker(comparing ? listener : null, onCancel)
      primary.setPicker(listener, onCancel)
    },
    setCompare(on) {
      comparing = on
      if (on && last) {
        secondary.render(last)
      }
      secondary.highlight(on ? highlighted : null)
      if (!on) {
        secondary.setPicker(null)
      }
    },
    destroy() {
      secondary.destroy()
      primary.destroy()
    },
  }
}
