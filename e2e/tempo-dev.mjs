// `pnpm tempo:dev`: Tempo (examples/tempo) in the browser preview from a
// clone of the repository, after `pnpm build`. The packages are not on npm
// yet, so the example cannot resolve them in its own folder: this copies it
// to a temporary folder, links the built workspace packages into it, and
// runs `wear dev` there until Ctrl-C. Edits to examples/tempo are not
// picked up; edit the copy whose path is printed, or run this again.
import { createProject, startDev } from './lib/project.mjs'

const project = createProject({ example: 'tempo' })
let dev
const stop = async () => {
  await dev?.stop()
  project.remove()
  process.exit(0)
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
try {
  dev = await startDev(project)
} catch (error) {
  project.remove()
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
console.log(`Tempo in the preview: ${dev.url}`)
console.log(`The copy it runs: ${project.dir}`)
console.log('Ctrl-C stops it.')
