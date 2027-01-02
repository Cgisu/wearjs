import { NATIVE_ICONS } from './icon-table'
import { kotlinString } from './shell-constants'
import type { GeneratedFile, PlatformContext } from './types'
import { APP_PACKAGE, SHELL_PACKAGE } from './wearos-kotlin'
import { widgetTypeName } from './watchos-widgets'
import { readWidgets, type WidgetContent, type WidgetEntry } from '../widgets'

/**
 * The widgetServices host feature of Wear OS: for each of the app's widgets
 * (`<appDir>/widgets.ts`) a complication data source, and a tile when the
 * widget asks for one, each a service class of its own. A watch face and the
 * tile carousel keep a widget by the name of its class, so the names stay.
 */

const SERVICES_PACKAGE = `${SHELL_PACKAGE}.widgets`
const complicationClass = (id: string): string => `${widgetTypeName(id)}Complication`
const tileClass = (id: string): string => `${widgetTypeName(id)}Tile`

/** Resource names are lower case; two ids never differ in case only. */
const resourceName = (part: string): string =>
  `wear_widget_${part.toLowerCase().replace(/-/g, '_')}`

const kotlinContent = (content: WidgetContent): string => {
  const given = Object.entries(content).map(([key, value]) => {
    if (typeof value === 'string') return `${key} = ${kotlinString(value)}`
    if (key === 'endsAt') return `${key} = ${value}L`
    return `${key} = ${Number.isInteger(value) ? `${value}.0` : value}`
  })
  return `WearWidgetContent(${given.join(', ')})`
}

const kotlinEntry = (entry: WidgetEntry): string => `    WearWidgetEntry(
      id = ${kotlinString(entry.id)},
      name = ${kotlinString(entry.name)},
      template = WearWidgetTemplate.${entry.template.toUpperCase()},
      icon = ${entry.icon === undefined ? '0' : `R.drawable.${resourceName(entry.icon)}`},
      tint = 0xFF${entry.tint.slice(1)}.toInt(),
      complication = "${SERVICES_PACKAGE}.${complicationClass(entry.id)}",
      tile = ${entry.tile ? `"${SERVICES_PACKAGE}.${tileClass(entry.id)}"` : 'null'},
      route = ${entry.open === undefined ? 'null' : kotlinString(entry.open.route)},
      params = ${kotlinString(JSON.stringify(entry.open?.params ?? {}))},
      placeholder = ${kotlinContent(entry.placeholder)},
    ),
`

const tableKt = (entries: readonly WidgetEntry[]): string => `package ${SHELL_PACKAGE}

import ${APP_PACKAGE}.R

/** The widgets the app declares in widgets.ts. */
object WearWidgetsTable {
  val entries: List<WearWidgetEntry> = listOf(
${entries.map(kotlinEntry).join('')}  )

  fun entry(id: String): WearWidgetEntry? = entries.firstOrNull { it.id == id }
}
`

const servicesKt = (entries: readonly WidgetEntry[]): string => `package ${SERVICES_PACKAGE}

import ${SHELL_PACKAGE}.WearWidgetComplication
${entries.some(entry => entry.tile) ? `import ${SHELL_PACKAGE}.WearWidgetTile\n` : ''}
// The system finds a widget by the name of its class.
${entries
  .map(
    entry =>
      `\nclass ${complicationClass(entry.id)} : WearWidgetComplication("${entry.id}")\n${
        entry.tile ? `\nclass ${tileClass(entry.id)} : WearWidgetTile("${entry.id}")\n` : ''
      }`,
  )
  .join('')}`

/** The text of a string resource: the XML escapes, and Android's own for quotes and backslashes. */
const resourceText = (text: string): string =>
  `"${text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/\s+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')}"`

const stringsXml = (
  entries: readonly WidgetEntry[],
): string => `<?xml version="1.0" encoding="utf-8"?>
<resources>
${entries
  .map(
    entry => `  <string name="${resourceName(entry.id)}_name">${resourceText(entry.name)}</string>
  <string name="${resourceName(entry.id)}_description">${resourceText(entry.description)}</string>
`,
  )
  .join('')}</resources>
`

const pathXml = (icon: (typeof NATIVE_ICONS)[number], color: string, indent: string): string =>
  `${indent}<path
${indent}    android:fillColor="${color}"${icon.fillRule === 'evenodd' ? `\n${indent}    android:fillType="evenOdd"` : ''}
${indent}    android:pathData="${icon.path}" />
`

const iconXml = (
  icon: (typeof NATIVE_ICONS)[number],
): string => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
${pathXml(icon, '#FFFFFFFF', '  ')}</vector>
`

/** A point of the circle with radius 150 around the middle of the preview. */
const onRing = (part: number): string => {
  const angle = 2 * Math.PI * part - Math.PI / 2
  return `${(200 + 150 * Math.cos(angle)).toFixed(1)},${(200 + 150 * Math.sin(angle)).toFixed(1)}`
}

/** An arc of the preview's ring, from the top clockwise. */
const arcXml = (part: number, color: string): string => `  <path
      android:strokeColor="${color}"
      android:strokeWidth="24"
      android:strokeLineCap="round"
      android:pathData="M${onRing(0)} A150,150 0 ${part > 0.5 ? 1 : 0} 1 ${onRing(part)}" />
`

/** A line in place of a text of the preview, in its middle. */
const lineXml = (top: number, width: number, height: number, color: string): string => {
  const round = height / 2
  const arc = (dy: number): string =>
    `A${round},${round} 0 0 1 ${dy > 0 ? 200 + width / 2 : 200 - width / 2},${dy > 0 ? top + height : top}`
  return `  <path
      android:fillColor="${color}"
      android:pathData="M${200 - width / 2},${top} H${200 + width / 2} ${arc(1)} H${200 - width / 2} ${arc(-1)} Z" />
`
}

/**
 * The picture of a tile in the list a person adds it from: 400 by 400, the
 * shape of its template with its icon and color, without texts.
 */
const previewXml = (entry: WidgetEntry): string => {
  const icon = NATIVE_ICONS.find(candidate => candidate.name === entry.icon)
  const ring =
    entry.template === 'value'
      ? lineXml(70, 90, 20, '#FFFFFF') +
        (icon === undefined
          ? lineXml(155, 180, 70, entry.tint)
          : lineXml(230, 140, 46, entry.tint)) +
        lineXml(icon === undefined ? 265 : 305, 80, 20, '#80FFFFFF')
      : arcXml(0.9999, `#40${entry.tint.slice(1)}`) + arcXml(0.65, entry.tint)
  const [size, top] = entry.template === 'value' ? [90, 115] : [120, 140]
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="400dp"
    android:height="400dp"
    android:viewportWidth="400"
    android:viewportHeight="400">
  <path
      android:fillColor="#FF000000"
      android:pathData="M0,0 H400 V400 H0 Z" />
${ring}${
    icon === undefined
      ? ''
      : `  <group
      android:scaleX="${size / 24}"
      android:scaleY="${size / 24}"
      android:translateX="${200 - size / 2}"
      android:translateY="${top}">
${pathXml(icon, entry.tint, '    ')}  </group>
`
  }</vector>
`
}

const widgetEntries = (ctx: Pick<PlatformContext, 'projectDir' | 'config'>): WidgetEntry[] =>
  readWidgets(ctx.projectDir, ctx.config.appDir)

/** The table, the service classes and the resources of the app's widgets. */
export const widgetServiceFiles = (ctx: PlatformContext): GeneratedFile[] => {
  const entries = widgetEntries(ctx)
  const main = `app/src/main/java/${SHELL_PACKAGE.replace(/\./g, '/')}`
  const res = 'app/src/main/res'
  const icons = [
    ...new Set(entries.flatMap(entry => (entry.icon === undefined ? [] : [entry.icon]))),
  ]
  return [
    { path: `${main}/WearWidgetsTable.kt`, content: tableKt(entries) },
    { path: `${main}/widgets/WearWidgetServices.kt`, content: servicesKt(entries) },
    { path: `${res}/values/wear_widgets.xml`, content: stringsXml(entries) },
    ...icons.map(name => ({
      path: `${res}/drawable/${resourceName(name)}.xml`,
      content: iconXml(NATIVE_ICONS.find(icon => icon.name === name)!),
    })),
    ...entries
      .filter(entry => entry.tile)
      .map(entry => ({
        path: `${res}/drawable/${resourceName(entry.id)}_preview.xml`,
        content: previewXml(entry),
      })),
  ]
}

/** The complication types of each template, the one that shows most first. */
const COMPLICATION_TYPES: Record<WidgetEntry['template'], string> = {
  progress: 'RANGED_VALUE,SHORT_TEXT,LONG_TEXT',
  value: 'SHORT_TEXT,LONG_TEXT',
  countdown: 'SHORT_TEXT,LONG_TEXT',
}

/**
 * The services of the app's widgets in the manifest. Only the system may bind
 * them: each asks for the permission that the system alone holds
 * (developer.android.com/training/wearables/complications/exposing-data,
 * developer.android.com/training/wearables/tiles/get_started).
 */
export const widgetServicesXml = (ctx: Pick<PlatformContext, 'projectDir' | 'config'>): string => {
  const service = (
    entry: WidgetEntry,
    {
      name,
      permission,
      action,
      metadata,
    }: Record<'name' | 'permission' | 'action' | 'metadata', string>,
  ): string => `
    <service
        android:name="${SERVICES_PACKAGE}.${name}"
        android:exported="true"
        android:label="@string/${resourceName(entry.id)}_name"
        android:description="@string/${resourceName(entry.id)}_description"
        android:icon="${entry.icon === undefined ? '@mipmap/ic_launcher' : `@drawable/${resourceName(entry.icon)}`}"
        android:permission="${permission}">
      <intent-filter>
        <action android:name="${action}" />
      </intent-filter>
${metadata}    </service>
`
  return widgetEntries(ctx)
    .map(
      entry =>
        service(entry, {
          name: complicationClass(entry.id),
          permission: 'com.google.android.wearable.permission.BIND_COMPLICATION_PROVIDER',
          action: 'android.support.wearable.complications.ACTION_COMPLICATION_UPDATE_REQUEST',
          // The app asks for an update when it has one, so the system never asks by the clock.
          metadata: `      <meta-data
          android:name="android.support.wearable.complications.SUPPORTED_TYPES"
          android:value="${COMPLICATION_TYPES[entry.template]}" />
      <meta-data
          android:name="android.support.wearable.complications.UPDATE_PERIOD_SECONDS"
          android:value="0" />
`,
        }) +
        (entry.tile
          ? service(entry, {
              name: tileClass(entry.id),
              permission: 'com.google.android.wearable.permission.BIND_TILE_PROVIDER',
              action: 'androidx.wear.tiles.action.BIND_TILE_PROVIDER',
              metadata: `      <meta-data
          android:name="androidx.wear.tiles.PREVIEW"
          android:resource="@drawable/${resourceName(entry.id)}_preview" />
`,
            })
          : ''),
    )
    .join('')
}
