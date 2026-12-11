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

const KEYS = {
  '/': { code: 'Slash', keyCode: 191, text: '/' },
  Escape: { code: 'Escape', keyCode: 27 },
  Enter: { code: 'Enter', keyCode: 13 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
}

/** Press a key in the focused element, the way a keyboard does (keydown, then keyup). */
export async function pressKey(page, key) {
  const { code, keyCode, text } = KEYS[key]
  const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(text ? { text } : {}) })
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

/**
 * Fill the Navigation panel's Open request form (route, params JSON, detail
 * JSON) and submit it. The Navigation tab must be shown. False when the form
 * is missing.
 */
export const sendOpenRequest = (page, { route, params = '', detail = '' }) =>
  page.evaluate(`(() => {
    const form = document.querySelector('form[aria-label="Open request"]')
    if (!form) return false
    const fields = form.querySelectorAll('input, textarea')
    const values = ${JSON.stringify([route, params, detail])}
    fields.forEach((field, index) => {
      field.value = values[index]
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    form.querySelector('button[type=submit]').click()
    return true
  })()`)

/**
 * The Navigation panel's history lines, newest first, each as one line of
 * text: the parts of a line (time, reason, path, note) joined by a space.
 */
export const historyLines = page =>
  page.evaluate(
    `[...document.querySelectorAll('.history-pane .history li')].map(e => [...e.children].map(part => part.textContent).join(' ').${squash})`,
  )

/**
 * Wait until the newest history line of the Navigation panel matches
 * `pattern`; a timeout names the line that was there.
 */
export const waitForHistoryLine = (page, pattern, description) =>
  page.waitFor(async () => {
    const line = (await historyLines(page))[0] ?? ''
    if (!pattern.test(line)) throw new Error(`the newest history line reads "${line}"`)
    return line
  }, description)

/** Type text into the focused element. */
export const typeText = (page, text) => page.send('Input.insertText', { text })

/** `data-scheme:data-contrast` of the dev page and of the inspector, as `page/inspector`. */
export const schemes = page =>
  page.evaluate(`(() => {
    const of = el => el ? el.getAttribute('data-scheme') + ':' + el.getAttribute('data-contrast') : '-'
    return of(document.querySelector('.wear-page')) + '/' + of(document.querySelector('.wd-root'))
  })()`)

/** Emulate the system colour scheme: `light`, `dark`, or `''` to stop emulating. */
export const emulateScheme = (page, value) =>
  page.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  })

/** Click a toolbar button of the dev page by its text. */
export const clickToolbar = (page, label) => clickByText(page, '.wear-toolbar button', `^${label}$`)
