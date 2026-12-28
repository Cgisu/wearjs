// The entries of the search, made from the rendered pages while the site is built.
import { createContentLoader } from 'vitepress'
import { entriesOf, type Entry } from './search'

declare const data: Entry[]
export { data }

export default createContentLoader(['README.md', 'guide/*.md', 'plugins/*.md', 'api/*.md'], {
  render: true,
  transform: pages =>
    pages.flatMap(({ url, html }) => entriesOf(url === '/README' ? '/contents' : url, html ?? '')),
})
