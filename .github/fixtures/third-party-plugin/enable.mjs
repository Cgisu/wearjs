// Turns the fixture plugin on in the wear.config.json of the current folder:
// "plugins": { "wear-plugin-echo": { "enabled": true } }.
import fs from 'node:fs'

const file = 'wear.config.json'
const config = JSON.parse(fs.readFileSync(file, 'utf8'))
config.plugins = { ...config.plugins, 'wear-plugin-echo': { enabled: true } }
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
