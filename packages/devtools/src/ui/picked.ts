import { inject, shallowRef } from 'vue'
import type { InjectionKey, ShallowRef } from 'vue'

/**
 * The path of a node picked in the preview. The shell sets it and shows the
 * Screen panel, which takes it and sets null: a pick arrives also when that
 * panel was never opened.
 */
export const pickedKey: InjectionKey<ShallowRef<string | null>> = Symbol('wear-devtools-picked')

export const usePicked = (): ShallowRef<string | null> =>
  inject(pickedKey, () => shallowRef(null), true)
