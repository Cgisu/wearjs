/**
 * The site's search: what is searched (one entry for each section of a page)
 * and how a query is answered. `search.data.mts` makes the entries while the
 * site is built; the search box asks `createSearch` in the browser.
 */
import MiniSearch from 'minisearch'

export type Kind = 'Guide' | 'Fixes' | 'Reference'

export interface Entry {
  title: string
  /** The page the section is on; empty for the page itself. */
  page: string
  kind: Kind
  url: string
  text: string
}

/** A title in pieces, with the words that were matched marked where they start a word. */
export function markWords(title: string, words: string[]): { text: string; marked: boolean }[] {
  const wanted = words
    .filter(word => word.length > 1)
    .sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (wanted.length === 0) return [{ text: title, marked: false }]
  return title
    .split(new RegExp(`(?<![\\p{L}\\p{N}])(${wanted.join('|')})`, 'giu'))
    .map((text, index) => ({ text, marked: index % 2 === 1 }))
    .filter(({ text }) => text !== '')
}

export interface Hit extends Entry {
  /** The words of the entries that the query matched, to mark in the result. */
  words: string[]
}

const TEXT_LIMIT = 900

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }

const text = (html: string): string =>
  html
    .replace(/<button[\s\S]*?<\/button>/g, '')
    .replace(/<a class="header-anchor"[\s\S]*?<\/a>/g, '')
    .replace(/<\/(p|li|td|th|div|pre|h\d)>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, name: string) => {
      if (ENTITIES[name]) return ENTITIES[name]
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return name.startsWith('#') ? String.fromCodePoint(code) : entity
    })
    .replace(/\u200b/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const kindOf = (url: string): Kind =>
  url.startsWith('/api/')
    ? 'Reference'
    : url.startsWith('/guide/troubleshooting')
      ? 'Fixes'
      : 'Guide'

/** The sections of a rendered page, split at its headings. */
export function entriesOf(url: string, html: string): Entry[] {
  const parts = html.split(/<h[1-6] id="([^"]*)"[^>]*>([\s\S]*?)<\/h[1-6]>/)
  const entries: Entry[] = []
  let page = ''
  for (let at = 1; at < parts.length; at += 3) {
    const title = text(parts[at + 1])
    entries.push({
      title,
      page,
      kind: kindOf(url),
      url: page ? `${url}#${parts[at]}` : url,
      text: text(parts[at + 2]).slice(0, TEXT_LIMIT),
    })
    page ||= title
  }
  return entries
}

/** Other words for what the guide calls by its own name. */
const ALSO: [RegExp, string][] = [
  [/^(vibrat\w*|buzz\w*|taptic)$/, 'haptics'],
  [/^gps$/, 'location'],
  [/^(pulse|bpm)$/, 'heart'],
  [/^alarms?$/, 'notifications'],
  [/^(voice|tts)$/, 'speech'],
  [/^(log-?in|auth)$/, 'sign-in'],
  [/^(steps|pedometer)$/, 'health'],
  [/^(accelerometer|gyroscope|gyro)$/, 'motion'],
  [/^(crown|bezel)$/, 'buttons'],
  [/^(complications?|tiles?|surfaces?|glances?)$/, 'widgets'],
  [/^(iphone|phone|companion)$/, 'phone-link'],
  [/^(keychain|keystore)$/, 'secure-storage'],
]

const MANY_WORDS = 4
const LIMIT = 24
/** A result this far below the best one shares only common words with the query. */
const LEAST_SHARE = 0.3

export function createSearch(entries: Entry[]): (query: string) => Hit[] {
  const index = new MiniSearch<Entry & { id: number }>({
    fields: ['title', 'page', 'text'],
    tokenize: value => value.split(/[^\p{L}\p{N}@/._-]+|[/._-]+(?=\s|$)|(?<=^|\s)[/._-]+/u),
  })
  index.addAll(entries.map((entry, id) => ({ ...entry, id })))
  return query => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const asked = words.map(word => ALSO.find(([pattern]) => pattern.test(word))?.[1] ?? word)
    const options = {
      prefix: (term: string) => term.length > 1,
      fuzzy: (term: string) => (term.length > 4 ? 0.2 : false),
      boost: { title: 5, page: 2 },
      // A page before its sections, and the guide before the generated reference.
      boostDocument: (id: number) =>
        (entries[id].page === '' ? 1.6 : 1) * (entries[id].kind === 'Reference' ? 0.6 : 1),
    }
    const all = index.search(asked.join(' '), { ...options, combineWith: 'AND' })
    // A pasted message holds the reader's own names, so not every word can match.
    const found =
      all.length > 0 || words.length < MANY_WORDS ? all : index.search(asked.join(' '), options)
    return found
      .slice(0, LIMIT)
      .filter(({ score }) => score >= found[0].score * LEAST_SHARE)
      .map(({ id, terms }) => ({ ...entries[id as number], words: terms }))
  }
}
