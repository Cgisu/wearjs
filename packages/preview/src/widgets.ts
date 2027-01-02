import type { Skin } from './devices'
import { glyph, node } from './render'
import type { PreviewNode } from './vnode'

/*
 * The app's widgets under the watch of the preview page, drawn from what the
 * development fallback of @wearjs/plugin-widgets hands to the page: the round
 * place of a watch face with, for Apple Watch, the wide card of the Smart
 * Stack, and, for Wear OS, the tile. A face draws the round place its own way,
 * so the picture shows the content and not the exact look.
 */

/** What a widget shows now, as the shells store it. */
export interface PreviewWidgetContent {
  readonly label: string
  readonly text?: string
  readonly unit?: string
  /** 0 to 1: the filled part of the ring. */
  readonly progress?: number
  /** Milliseconds since 1970; a countdown runs until then. */
  readonly endsAt?: number
  /** The text while no countdown runs. */
  readonly done?: string
}

/** One widget as the development fallback describes it. */
export interface PreviewWidget {
  readonly id: string
  readonly name: string
  readonly tint: string
  readonly icon?: string
  /** Wear OS: the widget is a tile, too. */
  readonly tile: boolean
  readonly content: PreviewWidgetContent
}

/** The time left as the watches write it: `3:05`, or `1:03:05` from an hour on. */
export const timeLeft = (endsAt: number, now: number): string => {
  const total = Math.max(0, Math.ceil((endsAt - now) / 1000))
  const two = (value: number): string => String(value).padStart(2, '0')
  const minutes = Math.floor(total / 60) % 60
  return total >= 3600
    ? `${Math.floor(total / 3600)}:${two(minutes)}:${two(total % 60)}`
    : `${minutes}:${two(total % 60)}`
}

/** The elements that hold {@link widgetText}. */
export const WIDGET_TEXT_SELECTOR = '.wear-widget-text, .wear-widget-number'

/** Whether a countdown of these widgets changes with the time. */
export const isCounting = (widgets: readonly PreviewWidget[], now: number): boolean =>
  widgets.some(({ content }) => (content.endsAt ?? 0) > now)

/** The main text of a widget; a countdown's changes with the time. */
export const widgetText = ({ content }: PreviewWidget, now: number): string =>
  content.endsAt !== undefined && content.endsAt > now
    ? timeLeft(content.endsAt, now)
    : (content.text ?? content.done ?? '')

const ring = (progress: number): PreviewNode => {
  const circle = (cls: string, extra: Record<string, string> = {}): PreviewNode =>
    node('circle', [cls], '', {
      attrs: { cx: '18', cy: '18', r: '16', fill: 'none', pathLength: '100', ...extra },
    })
  return node('svg', ['wear-widget-ring'], '', {
    attrs: { viewBox: '0 0 36 36', 'aria-hidden': 'true' },
    children: [
      circle('wear-widget-track'),
      ...(progress > 0
        ? [
            circle('wear-widget-value', {
              'stroke-dasharray': `${Math.round(progress * 1000) / 10} 100`,
              transform: 'rotate(-90 18 18)',
            }),
          ]
        : []),
    ],
  })
}

const icon = (widget: PreviewWidget): PreviewNode[] => {
  const drawn = widget.icon === undefined ? undefined : glyph(widget.icon, ['wear-widget-icon'])
  return drawn ? [drawn] : []
}

const span = (cls: string, text: string): PreviewNode => node('span', [cls], '', { text })

const round = (widget: PreviewWidget, now: number): PreviewNode => {
  const { progress } = widget.content
  return node('span', ['wear-widget-round'], '', {
    children: [
      ...(progress === undefined ? [] : [ring(progress)]),
      ...icon(widget),
      span('wear-widget-text', widgetText(widget, now)),
    ],
  })
}

const card = (widget: PreviewWidget, now: number): PreviewNode => {
  const { label, unit, progress } = widget.content
  return node('span', ['wear-widget-card'], '', {
    children: [
      node('span', ['wear-widget-head'], '', {
        children: [...icon(widget), span('wear-widget-label', label)],
      }),
      node('span', [progress === undefined ? 'wear-widget-big' : 'wear-widget-line'], '', {
        children: [
          span('wear-widget-text', widgetText(widget, now)),
          ...(unit === undefined ? [] : [span('wear-widget-unit', unit)]),
        ],
      }),
      ...(progress === undefined
        ? []
        : [
            node('span', ['wear-widget-bar'], '', {
              children: [
                node('span', ['wear-widget-fill'], '', {
                  attrs: { style: `width: ${Math.round(progress * 1000) / 10}%` },
                }),
              ],
            }),
          ]),
    ],
  })
}

const tile = (widget: PreviewWidget, now: number): PreviewNode => {
  const { label, unit, progress } = widget.content
  return node('span', ['wear-widget-tile'], '', {
    children: [
      span('wear-widget-label', label),
      node('span', ['wear-widget-main'], '', {
        children: [
          ...(progress === undefined ? [] : [ring(progress)]),
          ...icon(widget),
          span(
            progress === undefined ? 'wear-widget-number' : 'wear-widget-text',
            widgetText(widget, now),
          ),
          ...(unit === undefined ? [] : [span('wear-widget-unit', unit)]),
        ],
      }),
    ],
  })
}

/**
 * The widgets in the shapes of a skin, one button each: a click opens what a
 * tap on the watch opens. Its action's `handlerId` is the widget's id.
 */
export const renderWidgets = (
  widgets: readonly PreviewWidget[],
  skin: Skin,
  now: number,
): PreviewNode =>
  node('div', ['wear-widget-row', `wear-widgets-${skin}`], '', {
    children: widgets.map(widget => ({
      ...node('button', ['wear-widget'], '', {
        attrs: {
          type: 'button',
          'data-wear-widget': widget.id,
          title: `Open ${widget.name} as a tap on the watch does`,
          ...(/^#[0-9A-Fa-f]{6}$/.test(widget.tint)
            ? { style: `--wear-widget-tint: ${widget.tint}` }
            : {}),
        },
        children: [
          node('span', ['wear-widget-shapes'], '', {
            children: [
              round(widget, now),
              ...(skin === 'watchos'
                ? [card(widget, now)]
                : widget.tile
                  ? [tile(widget, now)]
                  : []),
            ],
          }),
          span('wear-widget-name', widget.name),
        ],
      }),
      action: { handlerId: widget.id },
    })),
  })
