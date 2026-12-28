/**
 * What works the same everywhere on a page, by attribute, because the
 * Markdown's HTML holds no components: `data-copy` copies the code of its
 * box, `data-choose` sets a choice the site remembers, `data-tip` is a label
 * shown on hover and focus.
 */

let tip: HTMLElement | undefined
let waiting: ReturnType<typeof setTimeout> | undefined

export function hideTip(): void {
  clearTimeout(waiting)
  tip?.classList.remove('on')
}

const TIP_GAP = 8
const TIP_MS = 2200

export function showTip(at: Element, text: string): void {
  if (!tip) {
    tip = document.createElement('div')
    tip.className = 'tip'
    tip.setAttribute('aria-hidden', 'true')
  }
  // Inside an open dialog, because the page behind it is covered.
  ;(at.closest('dialog') ?? document.body).append(tip)
  tip.textContent = text
  const box = at.getBoundingClientRect()
  const left = box.left + box.width / 2 - tip.offsetWidth / 2
  const above = box.top - tip.offsetHeight - TIP_GAP
  tip.style.left = `${Math.max(TIP_GAP, Math.min(innerWidth - tip.offsetWidth - TIP_GAP, left))}px`
  tip.style.top = `${above < TIP_GAP ? box.bottom + TIP_GAP : above}px`
  tip.classList.add('on')
  clearTimeout(waiting)
  waiting = setTimeout(hideTip, TIP_MS)
}

const DONE_MS = 1600
const doneTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>()

/** Copies a text and says so at the button; the text may still be loading. */
export async function copyFrom(button: Element, text: string | Promise<string>): Promise<void> {
  try {
    if (typeof text === 'string') {
      await navigator.clipboard.writeText(text)
    } else {
      // Given at once: a browser may refuse to copy after a wait.
      const blob = text.then(value => new Blob([value], { type: 'text/plain' }))
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    }
  } catch {
    showTip(button, 'The browser did not allow copying')
    return
  }
  button.classList.add('done')
  showTip(button, 'Copied')
  clearTimeout(doneTimers.get(button))
  doneTimers.set(
    button,
    setTimeout(() => button.classList.remove('done'), DONE_MS),
  )
}

const copyCode = (button: Element): void => {
  const blocks = [...(button.closest('.box')?.querySelectorAll('pre') ?? [])]
  const shown = blocks.find(block => block.offsetParent !== null)
  if (shown) void copyFrom(button, (shown.textContent ?? '').trimEnd())
}

/** Sets a choice such as `pm:pnpm`, or marks the one that is set. */
function choose(choice?: string): void {
  const chosen = document.documentElement.dataset
  if (choice) {
    const [name, value] = choice.split(':')
    chosen[name] = value
    try {
      localStorage.setItem(`wear-${name}`, value)
    } catch {
      // Kept for this page only.
    }
  }
  for (const button of document.querySelectorAll<HTMLElement>('[data-choose]')) {
    const [name, value] = button.dataset.choose!.split(':')
    button.setAttribute('aria-pressed', String(chosen[name] === value))
  }
}

export const markChoices = (): void => choose()

const TIP_DELAY_MS = 260

const closest = (event: Event, selector: string): HTMLElement | null =>
  event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null

export function installPageBehaviour(): void {
  document.addEventListener('click', event => {
    const copy = closest(event, '[data-copy]')
    if (copy) copyCode(copy)
    const pick = closest(event, '[data-choose]')
    if (pick) choose(pick.dataset.choose)
    // The mark beside a heading goes to it and copies its address.
    const anchor = closest(event, 'a.header-anchor') as HTMLAnchorElement | null
    if (anchor) void copyFrom(anchor, anchor.href)
  })
  document.addEventListener('pointerover', event => {
    const at = closest(event, '[data-tip]')
    if (event.pointerType === 'touch') return
    hideTip()
    if (!at) return
    waiting = setTimeout(
      () => showTip(at, at.classList.contains('done') ? 'Copied' : at.dataset.tip!),
      TIP_DELAY_MS,
    )
  })
  document.addEventListener('focusin', event => {
    const at = closest(event, '[data-tip]')
    if (at?.matches(':focus-visible')) showTip(at, at.dataset.tip!)
  })
  document.addEventListener('focusout', hideTip)
  addEventListener('scroll', hideTip, { passive: true })
}
