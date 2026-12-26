import { ref } from 'vue'
import type { Ref } from 'vue'
import { openTarget } from '../model'
import type { StackFrame } from '../model'
import { useDevtools } from './context'

export interface OpenFrame {
  canOpen(frame: StackFrame): boolean
  /** Open the source of a frame in the editor, through the host. */
  open(frame: StackFrame): void
  /** What the host said when it could not; shown once per message. */
  notice: Ref<string>
  dismiss(): void
}

// A message the user has dismissed is not shown again, in any panel.
const dismissed = new Set<string>()

export function useOpenFrame(): OpenFrame {
  const { adapter } = useDevtools()
  const notice = ref('')
  const show = (message: string | undefined): void => {
    if (message && !dismissed.has(message)) {
      notice.value = message
    }
  }
  return {
    notice,
    canOpen: frame => adapter.openInEditor !== undefined && openTarget(frame) !== undefined,
    open(frame) {
      const target = openTarget(frame)
      if (target === undefined) {
        return
      }
      try {
        const result = adapter.openInEditor?.(target.file, target.line, target.column)
        if (result) {
          result.then(
            answer => show(answer?.message),
            () => undefined,
          )
        }
      } catch {
        // An adapter that throws must not break the panel.
      }
    },
    dismiss() {
      dismissed.add(notice.value)
      notice.value = ''
    },
  }
}
