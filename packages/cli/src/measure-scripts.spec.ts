import { spawnSync } from 'child_process'
import * as path from 'path'

/**
 * The parsers behind `packages/cli/scripts/measure-wearos.mjs` and
 * `measure-watchos.mjs`, on text of the shape the platforms and the measure
 * builds print. The scripts themselves need a device.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const parse = require('../scripts/measure-parse.cjs') as {
  percentile(values: number[], fraction: number): number | undefined
  summarize(values: number[]): Record<string, number>
  parsePerfLines(text: string): {
    metric: string
    unit: string
    value?: number
    fields?: Record<string, number | string>
  }[]
  parseFullyDrawn(text: string): number | undefined
  parseAmStart(text: string): Record<string, number>
  parseMeminfo(text: string): Record<string, number | undefined>
  parseProcStat(text: string, ticks?: number): number | undefined
  findTapTarget(
    nodes: { text: string; desc: string; bounds: number[] }[],
    label: string,
  ): { x: number; y: number } | undefined
  parseThinningReport(text: string): { compressedBytes: number; uncompressedBytes: number }[]
}

describe('the percentiles', () => {
  it('are nearest-rank, as the recorders compute them', () => {
    const values = [10, 1, 5, 7, 3, 9, 2, 8, 4, 6]
    expect(parse.percentile(values, 0.5)).toBe(5)
    expect(parse.percentile(values, 0.95)).toBe(10)
    expect(parse.percentile([4], 0.95)).toBe(4)
    expect(parse.percentile([], 0.5)).toBeUndefined()
    expect(parse.summarize(values)).toEqual({ n: 10, min: 1, p50: 5, p95: 10, max: 10 })
    expect(parse.summarize([])).toEqual({ n: 0 })
  })
})

describe('the lines of the measure build', () => {
  it('are read from logcat and from standard output', () => {
    const log = [
      '12-06 10:00:00.100  4242  4242 I wear.perf: [wear perf] start.engine_ms=210',
      '12-06 10:00:00.200  4242  4242 I wear.perf: [wear perf] start.cold_ms=812',
      '[wear perf] render.apply_ms p50=1.3 p95=2.8 n=120',
      '[wear perf] action.roundTrip_ms p50=12.5 p95=30.0 n=99 none=1',
      '[wear perf] mem.footprint_kb=40960 at=first',
      'unrelated line',
    ].join('\n')
    expect(parse.parsePerfLines(log)).toEqual([
      { metric: 'start.engine', unit: 'ms', value: 210 },
      { metric: 'start.cold', unit: 'ms', value: 812 },
      { metric: 'render.apply', unit: 'ms', fields: { p50: 1.3, p95: 2.8, n: 120 } },
      {
        metric: 'action.roundTrip',
        unit: 'ms',
        fields: { p50: 12.5, p95: 30, n: 99, none: 1 },
      },
      { metric: 'mem.footprint', unit: 'kb', value: 40960, fields: { at: 'first' } },
    ])
  })
})

describe('what the platform reports', () => {
  it('has the launch time of the system, with and without whole seconds', () => {
    expect(
      parse.parseFullyDrawn(
        'I ActivityTaskManager: Fully drawn com.example.probe/wearjs.shell.MainActivity: +1s234ms',
      ),
    ).toBe(1234)
    expect(parse.parseFullyDrawn('Fully drawn com.example.probe/.MainActivity: +812ms')).toBe(812)
    expect(parse.parseFullyDrawn('nothing here')).toBeUndefined()
  })

  it('has the times of "am start -W"', () => {
    expect(
      parse.parseAmStart(
        'Starting: Intent { cmp=com.example.probe/wearjs.shell.MainActivity }\nStatus: ok\nActivity: x\nThisTime: 640\nTotalTime: 655\nWaitTime: 671\nComplete\n',
      ),
    ).toEqual({ thisMs: 640, totalMs: 655, waitMs: 671 })
  })

  it('has the memory of "dumpsys meminfo"', () => {
    const text = [
      ' App Summary',
      '                       Pss(KB)                        Rss(KB)',
      '           Java Heap:    12345                          30000',
      '         Native Heap:     6789                          10000',
      '           TOTAL PSS:    52310            TOTAL RSS:    90000       TOTAL SWAP PSS:        0',
    ].join('\n')
    expect(parse.parseMeminfo(text)).toEqual({
      totalPssKb: 52310,
      javaHeapKb: 12345,
      nativeHeapKb: 6789,
    })
    expect(parse.parseMeminfo('   TOTAL    48000    10    0')).toEqual({
      totalPssKb: 48000,
      javaHeapKb: undefined,
      nativeHeapKb: undefined,
    })
  })

  it('has the processor time of /proc/<pid>/stat, whatever the name of the process holds', () => {
    const line =
      '4242 (com.example (probe) x) S 1 4242 0 0 -1 4194624 1000 0 0 0 150 70 0 0 20 0 30 0 100 1000000 5000 18446744073709551615'
    expect(parse.parseProcStat(line)).toBe(2200)
    expect(parse.parseProcStat('garbage')).toBeUndefined()
  })

  it('has the centre of the control a label names', () => {
    const nodes = [
      { text: 'Workouts', desc: '', bounds: [0, 0, 100, 40] },
      { text: '', desc: 'Done', bounds: [20, 200, 120, 240] },
    ]
    expect(parse.findTapTarget(nodes, 'Done')).toEqual({ x: 70, y: 220 })
    expect(parse.findTapTarget(nodes, 'Missing')).toBeUndefined()
  })

  it('has the sizes of an app-thinning size report', () => {
    const text = [
      'Variant: Probe-1.ipa',
      'App size: 5.1 MB compressed, 12.2 MB uncompressed',
      '',
      'Variant: Probe-2.ipa',
      'App size: 640 KB compressed, 1.5 MB uncompressed',
    ].join('\n')
    expect(parse.parseThinningReport(text)).toEqual([
      { compressedBytes: 5_100_000, uncompressedBytes: 12_200_000 },
      { compressedBytes: 640_000, uncompressedBytes: 1_500_000 },
    ])
  })
})

describe('the scripts', () => {
  it.each(['measure-wearos.mjs', 'measure-watchos.mjs'])(
    '%s prints its usage and stops without a project',
    script => {
      const run = spawnSync(process.execPath, [path.join(__dirname, '../scripts', script)], {
        encoding: 'utf8',
      })
      expect(run.status).toBe(2)
      expect(run.stderr).toContain(`usage: ${script}`)
    },
  )
})
