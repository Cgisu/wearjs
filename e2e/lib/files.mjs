// Files through the browser's own pickers, driven over the DevTools protocol:
// downloads land in a folder of the check, and the next file chooser of a page
// is answered with a file of the check instead of a dialog.
import fs from 'node:fs'
import path from 'node:path'
import { waitFor } from './env.mjs'

/** Let downloads of every page of the browser land in `dir` under their suggested names. */
export const allowDownloads = (browser, dir) =>
  browser.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: dir,
    eventsEnabled: true,
  })

/** Wait for a finished download in `dir` whose name matches and that `known` does not list; returns its path. */
export const waitForDownload = (dir, pattern, known = [], description = 'a download') =>
  waitFor(() => {
    const name = fs
      .readdirSync(dir)
      .find(file => pattern.test(file) && !known.includes(file) && !file.endsWith('.crdownload'))
    if (!name) return undefined
    const file = path.join(dir, name)
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'))
      return file
    } catch {
      return undefined // still being written
    }
  }, description)

/**
 * Answer the next file chooser `page` opens with `file`. Resolves once the
 * file is set. Clicks that open a chooser need a user gesture: see `clickAsUser`.
 */
export async function chooseNextFile(page, file) {
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true })
  return new Promise((resolve, reject) => {
    const stop = page.on(message => {
      if (message.method !== 'Page.fileChooserOpened') return
      stop()
      page
        .send('DOM.setFileInputFiles', {
          files: [file],
          backendNodeId: message.params.backendNodeId,
        })
        .then(resolve, reject)
    })
  })
}

/** Click the first element matching `selector` whose text matches, as a user gesture. */
export async function clickAsUser(page, selector, pattern = '.') {
  const response = await page.send('Runtime.evaluate', {
    expression: `(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => new RegExp(${JSON.stringify(pattern)}).test(e.textContent.trim()))
      if (!el) return false
      el.click()
      return true
    })()`,
    userGesture: true,
    returnByValue: true,
  })
  return response.result?.value === true
}

/** The saved session files in `dir`. */
export const sessionFiles = dir =>
  fs.readdirSync(dir).filter(file => file.endsWith('.wear-session.json'))

/** Every string in a value, for checking what a file holds. */
export const stringsOf = value =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(stringsOf)
      : value && typeof value === 'object'
        ? Object.values(value).flatMap(stringsOf)
        : []
