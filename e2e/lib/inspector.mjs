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

/** Show the Screen tab, whose outline `treeText` and `clickTreeRow` read. */
export const showScreen = page =>
  page.waitFor(() => clickTab(page, 'Screen'), 'the Screen tab of the inspector')

/** Show the Activity tab with one of its filters (`All`, `Logs`, `Requests`, …). */
export async function showActivity(page, filter = 'All') {
  await page.waitFor(() => clickTab(page, 'Activity'), 'the Activity tab of the inspector')
  if (!(await clickByText(page, '.wd-panel .filters .wd-chip', `^${filter}\\b`)))
    throw new Error(`no "${filter}" filter in the Activity panel`)
}

/**
 * The lines of the Activity panel, newest first, as
 * `<title> | <preview> | <status> | <code> | <mark>`; `kind` keeps one kind
 * (`tap`, `call`, `request`, `event`, `log`).
 */
export const activityLines = (page, kind = '') =>
  page.evaluate(
    `[...document.querySelectorAll('.wd-panel tr.line${kind && `[data-kind="${kind}"]`}')].map(r => ['.title', '.preview', '.status', '.code', '.wd-pill'].map(s => (r.querySelector(s)?.textContent ?? '').${squash}).join(' | '))`,
  )

const ANSWER_FORM = {
  plugin: '.wd-panel select[aria-label="Plugin to answer"]',
  method: '.wd-panel select[aria-label="Method to answer"]',
  answer: '.wd-panel select[aria-label="Answer of the call"]',
  often: '.wd-panel select[aria-label="How often"]',
}

const setField = (page, selector, value) =>
  page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (!input) return false
    input.value = ${JSON.stringify(value)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  })()`)

/** The plugins the form of the Simulate tab offers. */
export const answerPlugins = page =>
  page.evaluate(
    `[...(document.querySelector(${JSON.stringify(ANSWER_FORM.plugin)})?.options ?? [])].map(o => o.value)`,
  )

/** The answers the form offers for the plugin and the method chosen. */
export const offeredAnswers = page =>
  page.evaluate(
    `[...(document.querySelector(${JSON.stringify(ANSWER_FORM.answer)})?.options ?? [])].map(o => o.textContent.trim())`,
  )

/** The answers the app holds, as the Simulate tab words them. */
export const heldAnswers = page =>
  page.evaluate(
    `[...document.querySelectorAll('.wd-panel .answer-list li .answer-text')].map(e => e.textContent.trim())`,
  )

/** Fill the form of the Simulate tab and set the answer; `params` maps a placeholder to its value. */
export async function setAnswer(page, { plugin, method, answer, params = {}, every = false }) {
  if (!(await chooseOption(page, ANSWER_FORM.plugin, plugin)))
    throw new Error(`no ${plugin} option`)
  if (!(await chooseOption(page, ANSWER_FORM.method, method))) {
    // A method the app has not called and no table names is typed.
    if (!(await chooseOption(page, ANSWER_FORM.method, 'Another method…')))
      throw new Error('no choice of another method')
    await page.waitFor(
      () => setField(page, '.wd-panel input[aria-label="Name of the method"]', method),
      'the field for the name of the method',
    )
  }
  await page.waitFor(
    async () => (await offeredAnswers(page)).includes(answer),
    `the answers to offer "${answer}" for ${plugin}.${method}`,
  )
  if (!(await chooseOption(page, ANSWER_FORM.answer, answer)))
    throw new Error(`could not choose ${answer}`)
  for (const [name, value] of Object.entries(params)) {
    await page.waitFor(
      () => setField(page, `.wd-panel input[aria-label="Value for ${name}"]`, value),
      `the field for {${name}}`,
    )
  }
  if (!(await chooseOption(page, ANSWER_FORM.often, every ? 'every time' : 'the next time')))
    throw new Error('no choice of how often')
  if (!(await clickByText(page, '.wd-panel .answer-form button', '^Set answer$')))
    throw new Error('no Set answer button')
}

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

/** Click a toolbar button of the dev page by its text; one that is hidden counts as not there. */
export const clickToolbar = (page, label) =>
  clickByText(
    page,
    '.wear-toolbar button:not([hidden]), .wear-stage-tools button:not([hidden])',
    `^${label}$`,
  )

/** What the page's bar says about the app on show. */
export const pageStatus = page =>
  page.evaluate("document.querySelector('.wear-status')?.textContent.trim() ?? ''")

/** The name of the app that runs in the page itself, among the targets. */
export const WEB_TARGET = 'Copy on this computer'

/** The targets the page's bar offers, and which one is chosen; empty while it offers none. */
export const pageTargets = page =>
  page.evaluate(`(() => {
    const group = document.querySelector('[role=radiogroup][aria-label=Target]')
    return group && !group.hidden
      ? [...group.querySelectorAll('[role=radio]')].map(b => ({ label: b.textContent.trim(), chosen: b.getAttribute('aria-checked') === 'true' }))
      : []
  })()`)

export const chosenTarget = async page =>
  (await pageTargets(page)).find(target => target.chosen)?.label

/** Choose the target whose name contains `label`. */
export const chooseTarget = (page, label) =>
  page.evaluate(`(() => {
    const found = [...document.querySelectorAll('[role=radiogroup][aria-label=Target] [role=radio]')].find(b => b.textContent.includes(${JSON.stringify(label)}))
    if (found) found.click()
    return Boolean(found)
  })()`)
