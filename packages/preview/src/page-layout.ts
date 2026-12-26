/*
 * The room of the preview page's stage: the watch beside the inspector, or
 * above it in a narrow window. The stage has the size the user gave it, kept
 * so that both it and the inspector stay usable.
 */

/** Below this window width the watch stands above the inspector. */
export const STACK_BELOW = 900

export interface StageRoom {
  /** The page's width, or its height when `stacked`, that both parts share. */
  readonly total: number
  readonly stacked: boolean
  /** Both skins are shown side by side, which takes more width. */
  readonly comparing: boolean
}

const STAGE_MIN = { beside: 240, stacked: 120 } as const
const PANEL_MIN = { beside: 340, stacked: 200 } as const

/** The size a stage has before anyone moved the divider. */
export const defaultStage = ({ stacked, comparing }: StageRoom): number =>
  stacked ? 330 : comparing ? 580 : 330

/** A size that leaves room for both parts; with too little room they share it. */
export const stageSize = (wanted: number | undefined, room: StageRoom): number => {
  const { total, stacked } = room
  const least = stacked ? STAGE_MIN.stacked : STAGE_MIN.beside
  const other = stacked ? PANEL_MIN.stacked : PANEL_MIN.beside
  if (total <= least + other) {
    return Math.round((total * least) / (least + other))
  }
  return Math.round(Math.min(total - other, Math.max(least, wanted ?? defaultStage(room))))
}

/** The storage key of a stage's size; each layout keeps its own. */
export const stageKey = ({ stacked, comparing }: StageRoom): string =>
  `preview.stage${stacked ? '.stacked' : comparing ? '.compare' : ''}`

/** The storage key of the choice to hide the watch. */
export const STAGE_HIDDEN_KEY = 'preview.stage.hidden'

/** A stored size, when it is one. */
export const readStage = (text: string | null): number | undefined => {
  const value = text === null || text === '' ? NaN : Number(text)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

const STEP = 16

/** Where a key moves the divider; undefined for a key it does not take. */
export const stageKeySize = (key: string, size: number): number | undefined => {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return size - STEP
    case 'ArrowRight':
    case 'ArrowDown':
      return size + STEP
    case 'Home':
      return 0
    case 'End':
      return Number.MAX_SAFE_INTEGER
    default:
      return undefined
  }
}
