import * as fs from 'fs'
import * as path from 'path'
import { CONFIG_FILE, WearConfig, validateConfig, writeConfig } from '../config'
import { CONFIG_SCHEMA_PATH } from '../config-spec'
import { writeFileEnsuring } from '../fsutil'
import { starterAppJs } from '../platforms/shell-bootstrap'

export interface InitOptions {
  projectDir: string
  appName: string
  appId: string
  appDir?: string
}

/** Create wear.config.json and a starter Glance app. */
export function initProject(options: InitOptions): { configPath: string; config: WearConfig } {
  const { projectDir } = options
  const configPath = path.join(projectDir, CONFIG_FILE)
  if (fs.existsSync(configPath)) {
    throw new Error(`${CONFIG_FILE} already exists in ${projectDir}`)
  }

  const config = validateConfig({
    $schema: CONFIG_SCHEMA_PATH,
    appId: options.appId,
    appName: options.appName,
    appDir: options.appDir ?? 'app',
  })
  writeConfig(projectDir, config)

  const entry = path.join(projectDir, config.appDir, 'app.js')
  if (!fs.existsSync(entry)) {
    writeFileEnsuring(entry, starterAppJs)
  }

  return { configPath, config }
}
