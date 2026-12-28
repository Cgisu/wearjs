const files = import.meta.glob<string>('./icons/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default',
})

/** What is inside the `<svg>` element of each file in `icons/`. */
const bodies = new Map(
  Object.entries(files).map(([file, svg]) => [
    file.slice('./icons/'.length, -'.svg'.length),
    svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).trim(),
  ]),
)

export const iconBody = (name: string): string => bodies.get(name) ?? ''
