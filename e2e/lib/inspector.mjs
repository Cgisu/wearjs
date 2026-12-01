// Queries shared by the checks that look at the dev page or the inspector.
// Each takes a `Page` and returns plain values.

const squash = "replace(/\\s+/g, ' ').trim()"

export const treeText = page =>
  page.evaluate(
    `[...document.querySelectorAll('[role=treeitem]')].map(e => e.textContent.${squash}).join(' | ')`,
  )

export const tabNames = page =>
  page.evaluate(`[...document.querySelectorAll('[role=tab]')].map(e => e.textContent.${squash})`)

/** Click the first element matching `selector` whose text satisfies the regex source. */
export const clickByText = (page, selector, pattern) =>
  page.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => new RegExp(${JSON.stringify(pattern)}).test(e.textContent.${squash}))
    if (!el) return false
    el.click()
    return true
  })()`)

export const clickTreeRow = (page, text) =>
  page.evaluate(`(() => {
    const el = [...document.querySelectorAll('[role=treeitem]')].find(e => e.textContent.includes(${JSON.stringify(text)}))
    if (!el) return false
    el.click()
    return true
  })()`)

export const clickTab = (page, name) => clickByText(page, '[role=tab]', `^${name}`)

/** Click a button drawn by the preview (the stage) whose text matches the regex source. */
export const clickPreview = (page, pattern, scope = '.wear-watch') =>
  clickByText(page, `${scope} button[data-wear-path]`, pattern)

export const previewTitle = (page, scope = '.wear-watch') =>
  page.evaluate(
    `document.querySelector(${JSON.stringify(scope + ' .wear-title')})?.textContent ?? ''`,
  )

export const previewText = (page, scope = '.wear-watch') =>
  page.evaluate(`(document.querySelector(${JSON.stringify(scope)})?.innerText ?? '').${squash}`)

export const panelText = page =>
  page.evaluate(`(document.querySelector('.wd-panel')?.innerText ?? '').${squash}`)

export const selectedRow = page =>
  page.evaluate(
    `document.querySelector('[role=treeitem][aria-selected=true]')?.textContent.${squash} ?? ''`,
  )

/** The control in the details pane for the selected node's action (Tap, Select, Change). */
export const clickDetailsAction = (page, verb) =>
  page.evaluate(`(() => {
    const b = [...document.querySelectorAll('.details-pane button')].find(x => x.textContent.trim() === ${JSON.stringify(verb)})
    if (!b) return false
    b.click()
    return true
  })()`)

export const buildErrorText = page =>
  page.evaluate(
    `(() => { const o = document.querySelector('.wear-build-error'); return o && !o.hidden ? o.textContent : '' })()`,
  )

/** Choose an option of a select by its visible label. */
export const chooseOption = (page, selectSelector, label) =>
  page.evaluate(`(() => {
    const s = document.querySelector(${JSON.stringify(selectSelector)})
    const i = s ? [...s.options].findIndex(o => o.textContent.trim() === ${JSON.stringify(label)}) : -1
    if (i < 0) return false
    s.selectedIndex = i
    s.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  })()`)
