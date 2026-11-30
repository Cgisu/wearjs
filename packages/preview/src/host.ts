import type { ActionPayload, RenderPayload, UiHost } from '@wearjs/ui'
import type { PreviewHandle } from './dom'

/**
 * A UiHost that draws into a preview, so an app runs in the browser with
 * `app.start(createPreviewHost(handle))`. Actions that arrive without a
 * `renderId` are stamped with the id of the last payload drawn.
 */
export const createPreviewHost = (handle: Pick<PreviewHandle, 'render' | 'onAction'>): UiHost => {
  let lastRenderId: number | undefined
  return {
    render(payload: RenderPayload) {
      lastRenderId = payload.renderId
      handle.render(payload)
    },
    onAction(listener: (action: ActionPayload) => void) {
      return handle.onAction(action => {
        const renderId = action.renderId ?? lastRenderId
        listener(renderId === undefined ? action : { ...action, renderId })
      })
    },
  }
}
