import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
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
  parseSequence(text: string): {
    source: 'end' | 'progress' | 'none'
    'render.apply'?: Record<string, number>
    'action.roundTrip'?: Record<string, number>
    end: Record<string, number>
    progress: Record<string, number>
    roundTrips: number
  }
  progressRoundTrips(text: string): number
  watchGrowthKb(text: string): number | undefined
  parseFullyDrawn(text: string): number | undefined
  parseAmStart(text: string): Record<string, number>
  parseMeminfo(text: string): Record<string, number | undefined>
  parseMeminfoRows(text: string): {
    rows: Record<
      string,
      {
        pssKb: number
        privateDirtyKb: number
        heapSizeKb?: number
        heapAllocKb?: number
        heapFreeKb?: number
      }
    >
    summary: { graphicsKb?: number; privateOtherKb?: number }
  }
  parseProfileBroadcast(text: string): { ok: boolean; code?: number; reason?: string }
  parseDexopt(text: string, applicationId: string): { filter: string; reason?: string } | undefined
  parseSamplePoints(text: string): number[]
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

describe('mem.growth', () => {
  it('is the footprint after render 600 minus the footprint after render 200', () => {
    const text = [
      '[wear perf] mem.footprint_kb=24800 at=first',
      '[wear perf] mem.footprint_kb=28600 at=render200',
      '[wear perf] mem.engine_kb=4000 at=render200',
      '[wear perf] mem.footprint_kb=29400 at=render600',
      '[wear perf] mem.footprint_kb=29500 at=end',
    ].join('\n')
    expect(parse.memGrowthKb(text)).toBe(800)
  })

  it('is undefined when a sample is missing, as on a run with fewer renders', () => {
    const text = [
      '[wear perf] mem.footprint_kb=24800 at=first',
      '[wear perf] mem.footprint_kb=28600 at=render200',
    ].join('\n')
    expect(parse.memGrowthKb(text)).toBeUndefined()
  })
})

describe('mem.growth on watchOS', () => {
  const sample = (trips: number, footprint: number, dirty: number): string[] => [
    `[wear perf] action.roundTrip_ms p50=2.5 p95=8.3 n=${trips} none=0 at=progress`,
    `[wear perf] mem.footprint_kb=${footprint} at=progress`,
    `[wear perf] mem.dirty_kb=${dirty} at=progress`,
  ]
  const left = [
    '[wear perf] action.roundTrip_ms p50=2.5 p95=8.3 n=363 none=0',
    '[wear perf] mem.dirty_kb=20600 at=end',
  ]

  it('is the growth of the written pages, which a step of the footprint does not change', () => {
    const text = [
      ...sample(180, 18500, 20400),
      ...sample(200, 18600, 20500),
      ...sample(380, 21600, 20510),
      ...sample(600, 21660, 20580),
      ...sample(620, 21540, 21000),
    ].join('\n')
    expect(parse.watchGrowthKb(text)).toBe(80)
  })

  it('starts again when the app leaves the front', () => {
    const first = [...sample(200, 18600, 20500), ...left]
    expect(parse.watchGrowthKb([...first, ...sample(600, 1, 21000)].join('\n'))).toBeUndefined()
    const second = [...sample(200, 1, 20900), ...sample(600, 1, 21000)]
    expect(parse.watchGrowthKb([...first, ...second].join('\n'))).toBe(100)
  })

  it('is undefined with fewer than 600 round trips', () => {
    expect(parse.watchGrowthKb(sample(200, 18600, 20500).join('\n'))).toBeUndefined()
  })
})

describe('the lines of the sequence of taps', () => {
  const progress = (n: number, p50: number): string[] => [
    `[wear perf] render.apply_ms p50=1.${p50} p95=2.5 n=${n + 5} at=progress`,
    `[wear perf] action.roundTrip_ms p50=${p50}.5 p95=30.0 n=${n} none=0 at=progress`,
    `[wear perf] mem.footprint_kb=${40000 + n} at=progress`,
    `[wear perf] mem.engine_kb=9000 at=progress`,
    `[wear perf] cpu.total_ms=${n * 10} at=progress`,
  ]
  const start = ['[wear perf] start.cold_ms=812', '[wear perf] mem.footprint_kb=39000 at=first']

  it('reads the progress lines like the other lines, with the sampling point', () => {
    const entries = parse.parsePerfLines(progress(20, 7).join('\n'))
    expect(entries[1]).toEqual({
      metric: 'action.roundTrip',
      unit: 'ms',
      fields: { p50: 7.5, p95: 30, n: 20, none: 0, at: 'progress' },
    })
    expect(entries[2]).toEqual({
      metric: 'mem.footprint',
      unit: 'kb',
      value: 40020,
      fields: { at: 'progress' },
    })
  })

  it('takes the numbers from the last progress lines when the app printed no end', () => {
    const text = [...start, ...progress(20, 7), ...progress(40, 8)].join('\n')
    const found = parse.parseSequence(text)
    expect(found.source).toBe('progress')
    expect(found['render.apply']).toEqual({ p50: 1.8, p95: 2.5, n: 45 })
    expect(found['action.roundTrip']).toEqual({ p50: 8.5, p95: 30, n: 40, none: 0 })
    expect(found.roundTrips).toBe(40)
    expect(found.progress).toEqual({ 'mem.footprint': 40040, 'mem.engine': 9000, 'cpu.total': 400 })
    expect(found.end).toEqual({})
  })

  it('takes the numbers from the end summary when there is one, and not from the progress', () => {
    const text = [
      ...start,
      ...progress(20, 7),
      '[wear perf] render.apply_ms p50=1.1 p95=2.2 n=33',
      '[wear perf] action.roundTrip_ms p50=6.5 p95=9.0 n=27 none=1',
      '[wear perf] mem.footprint_kb=41000 at=end',
      '[wear perf] mem.engine_kb=9100 at=end',
      '[wear perf] cpu.total_ms=2200 at=end',
    ].join('\n')
    const found = parse.parseSequence(text)
    expect(found.source).toBe('end')
    expect(found['render.apply']).toEqual({ p50: 1.1, p95: 2.2, n: 33 })
    expect(found['action.roundTrip']).toEqual({ p50: 6.5, p95: 9, n: 27, none: 1 })
    expect(found.roundTrips).toBe(27)
    expect(found.end).toEqual({ 'mem.footprint': 41000, 'mem.engine': 9100, 'cpu.total': 2200 })
  })

  it('reports an end that holds no round trip', () => {
    const found = parse.parseSequence(
      [
        ...start,
        '[wear perf] render.apply_ms p50=0.0 p95=0.0 n=1',
        '[wear perf] mem.footprint_kb=41000 at=end',
      ].join('\n'),
    )
    expect(found.source).toBe('end')
    expect(found['action.roundTrip']).toBeUndefined()
    expect(found.roundTrips).toBe(0)
  })

  it('has no sequence in a console that holds the start only', () => {
    const found = parse.parseSequence(start.join('\n'))
    expect(found.source).toBe('none')
    expect(found['render.apply']).toBeUndefined()
    expect(found.roundTrips).toBe(0)
  })

  it('counts the round trips so far from the last progress summary', () => {
    expect(parse.progressRoundTrips(start.join('\n'))).toBe(0)
    expect(parse.progressRoundTrips([...start, ...progress(20, 7)].join('\n'))).toBe(20)
    expect(parse.progressRoundTrips([...progress(20, 7), ...progress(40, 8)].join('\n'))).toBe(40)
    expect(
      parse.progressRoundTrips('[wear perf] action.roundTrip_ms p50=1.0 p95=2.0 n=9 none=0'),
    ).toBe(0)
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

  it('has the rows of the table of dumpsys meminfo and the lines of its summary', () => {
    const text = [
      '** MEMINFO in pid 2838 [com.example.starter] **',
      '                   Pss  Private  Private     Swap      Rss     Heap     Heap     Heap',
      '                 Total    Dirty    Clean    Dirty    Total     Size    Alloc     Free',
      '                ------   ------   ------   ------   ------   ------   ------   ------',
      '  Native Heap     9412     9332        0        0    12592    22780    15953     2255',
      '  Dalvik Heap     3192     2976        0        0    11160     6836     3418     3418',
      ' Dalvik Other     2501     1692        0        0     4208                           ',
      '     .so mmap     2658      268      360        0    35000                           ',
      '      Unknown      585      548       32        0     1540                           ',
      '        TOTAL    25696    15728     3024        0   154092    29616    19371     5673',
      ' App Summary',
      '           Java Heap:     3440                          43600',
      '            Graphics:        0                              0',
      '       Private Other:     2296',
      '           TOTAL PSS:    25696            TOTAL RSS:   154092      TOTAL SWAP (KB):        0',
      '               Views:        6         ViewRootImpl:        1',
    ].join('\n')
    const parsed = parse.parseMeminfoRows(text)
    expect(Object.keys(parsed.rows)).toEqual([
      'Native Heap',
      'Dalvik Heap',
      'Dalvik Other',
      '.so mmap',
      'Unknown',
      'TOTAL',
    ])
    expect(parsed.rows['Native Heap']).toEqual({
      pssKb: 9412,
      privateDirtyKb: 9332,
      heapSizeKb: 22780,
      heapAllocKb: 15953,
      heapFreeKb: 2255,
    })
    expect(parsed.rows['Dalvik Other']).toEqual({ pssKb: 2501, privateDirtyKb: 1692 })
    expect(parsed.rows['.so mmap']).toEqual({ pssKb: 2658, privateDirtyKb: 268 })
    expect(parsed.summary).toEqual({ graphicsKb: 0, privateOtherKb: 2296 })
    expect(parse.parseMeminfoRows('nothing here')).toEqual({
      rows: {},
      summary: { graphicsKb: undefined, privateOtherKb: undefined },
    })
  })

  it('has the taps of --samples-at, ascending and without repeats', () => {
    expect(parse.parseSamplePoints('600, 200,600,1000')).toEqual([200, 600, 1000])
    expect(parse.parseSamplePoints('50')).toEqual([50])
    for (const bad of ['', '0', '200,,600', 'a', '-5', '1.5']) {
      expect(() => parse.parseSamplePoints(bad)).toThrow('--samples-at')
    }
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

  it('tells whether the baseline profile was installed', () => {
    const answer = (code: number) =>
      parse.parseProfileBroadcast(
        `Broadcasting: Intent { act=androidx.profileinstaller.action.INSTALL_PROFILE }\nBroadcast completed: result=${code}\n`,
      )
    expect(answer(1)).toEqual({ ok: true, code: 1 })
    expect(answer(2)).toEqual({ ok: true, code: 2 })
    expect(answer(6)).toEqual({ ok: false, code: 6, reason: 'the app carries no baseline profile' })
    expect(answer(42)).toEqual({ ok: false, code: 42, reason: 'result 42' })
    expect(parse.parseProfileBroadcast('')).toEqual({
      ok: false,
      reason: 'the broadcast gave no result',
    })
  })

  it('reads how the system compiled the app, and not another package', () => {
    const text = [
      'Dexopt state:',
      '  [com.example.other]',
      '    path: /data/app/other/base.apk',
      '      arm: [status=speed] [reason=prebuilt]',
      '  [com.example.app]',
      '    path: /data/app/app/base.apk',
      '      arm: [status=speed-profile] [reason=cmdline] [primary-abi]',
      '        [location is /data/app/app/oat/arm/base.odex]',
      '  [com.example.none]',
      '  [com.example.last]',
      '    path: /data/app/last/base.apk',
      '      arm64: [status=verify] [reason=install]',
    ].join('\n')
    expect(parse.parseDexopt(text, 'com.example.app')).toEqual({
      filter: 'speed-profile',
      reason: 'cmdline',
    })
    expect(parse.parseDexopt(text, 'com.example.last')?.filter).toBe('verify')
    expect(parse.parseDexopt(text, 'com.example.none')).toBeUndefined()
    expect(parse.parseDexopt(text, 'com.example')).toBeUndefined()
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

/**
 * `measure-watchos.mjs` end to end with a fake `xcrun` first on the PATH: the
 * fake answers every `devicectl` call, and prints the lines of the case for
 * each launch (the first launch is the start, the second the sequence). The
 * script needs `plutil`, so these cases run on macOS only.
 */
const runWatchos = process.platform === 'darwin' ? it : it.skip

describe('the sequence of measure-watchos.mjs', () => {
  const start = ['[wear perf] start.cold_ms=812', '[wear perf] mem.footprint_kb=39000 at=first']
  const progress = [
    '[wear perf] render.apply_ms p50=1.8 p95=2.5 n=45 at=progress',
    '[wear perf] action.roundTrip_ms p50=8.5 p95=30.0 n=40 none=0 at=progress',
    '[wear perf] mem.footprint_kb=40040 at=progress',
    '[wear perf] mem.engine_kb=9000 at=progress',
    '[wear perf] cpu.total_ms=400 at=progress',
  ]

  const measure = (
    sequenceLines: string[],
    holdSequence: boolean,
    sequenceSeconds: number,
  ): { stdout: string; result: Record<string, unknown> } => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-measure-watchos-')))
    try {
      const fake = path.join(dir, 'bin')
      fs.mkdirSync(fake)
      fs.writeFileSync(
        path.join(fake, 'xcrun'),
        [
          '#!/bin/sh',
          `dir=${JSON.stringify(dir)}`,
          'if [ "$3" = "process" ]; then',
          '  n=$(( $(cat "$dir/count" 2>/dev/null || echo 0) + 1 ))',
          '  echo $n > "$dir/count"',
          '  cat "$dir/launch-$n.txt"',
          '  if [ -f "$dir/hold-$n" ]; then exec sleep 30; fi',
          'fi',
          'exit 0',
          '',
        ].join('\n'),
        { mode: 0o755 },
      )
      fs.writeFileSync(path.join(dir, 'launch-1.txt'), `${start.join('\n')}\n`)
      fs.writeFileSync(path.join(dir, 'hold-1'), '')
      fs.writeFileSync(path.join(dir, 'launch-2.txt'), `${sequenceLines.join('\n')}\n`)
      if (holdSequence) fs.writeFileSync(path.join(dir, 'hold-2'), '')
      const app = path.join(
        dir,
        'project/platforms/watchos/build-device/Build/Products/Measure-watchos/Probe.app',
      )
      fs.mkdirSync(app, { recursive: true })
      fs.writeFileSync(
        path.join(app, 'Info.plist'),
        '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.probe.watchkitapp</string></dict></plist>',
      )
      const out = path.join(dir, 'out.json')
      const run = spawnSync(
        process.execPath,
        [
          path.join(__dirname, '../scripts/measure-watchos.mjs'),
          path.join(dir, 'project'),
          '--device',
          'X',
          '--runs',
          '1',
          '--sequence',
          String(sequenceSeconds),
          '--skip-build',
          '--out',
          out,
        ],
        { encoding: 'utf8', env: { ...process.env, PATH: `${fake}:${process.env.PATH}` } },
      )
      expect(run.status).toBe(0)
      const result = JSON.parse(fs.readFileSync(out, 'utf8')).metrics.sequence
      return { stdout: run.stdout, result }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  runWatchos(
    'ends on the end summary, which wins over the progress lines',
    () => {
      const { stdout, result } = measure(
        [
          ...progress,
          '[wear perf] render.apply_ms p50=1.1 p95=2.2 n=33',
          '[wear perf] action.roundTrip_ms p50=6.5 p95=9.0 n=27 none=1',
          '[wear perf] mem.footprint_kb=41000 at=end',
        ],
        true,
        20,
      )
      expect(result.ended).toBe('end')
      expect(result.numbersFrom).toBe('end')
      expect(result.roundTrips).toBe(27)
      expect(result['action.roundTrip']).toEqual({ p50: 6.5, p95: 9, n: 27, none: 1 })
      expect(stdout).toContain('round trips so far: 40')
      expect(stdout).toContain(
        'Sequence ended with the end summary of the app: 27 round trips recorded.',
      )
      expect(stdout).not.toContain('went to the background')
    },
    30_000,
  )

  runWatchos(
    'keeps the progress lines when the console closes without an end summary',
    () => {
      const { stdout, result } = measure(progress, false, 20)
      expect(result.ended).toBe('console closed')
      expect(result.numbersFrom).toBe('progress')
      expect(result.roundTrips).toBe(40)
      expect(result['action.roundTrip']).toEqual({ p50: 8.5, p95: 30, n: 40, none: 0 })
      expect(result.progress).toEqual({
        'mem.footprint': 40040,
        'mem.engine': 9000,
        'cpu.total': 400,
      })
      expect(stdout).toContain(
        'Sequence ended because the console closed before the end summary: 40 round trips recorded, from the last progress lines.',
      )
    },
    30_000,
  )

  runWatchos(
    'keeps the progress lines when the time runs out',
    () => {
      const { stdout, result } = measure(progress, true, 2)
      expect(result.ended).toBe('timeout')
      expect(result.numbersFrom).toBe('progress')
      expect(result.roundTrips).toBe(40)
      expect(stdout).toContain(
        'Sequence ended at the timeout of 2 s without an end summary: 40 round trips recorded, from the last progress lines.',
      )
    },
    30_000,
  )

  runWatchos(
    'says so when the app went to the background before any round trip',
    () => {
      const { stdout, result } = measure(
        [
          '[wear perf] render.apply_ms p50=0.0 p95=0.0 n=1',
          '[wear perf] mem.footprint_kb=41000 at=end',
        ],
        true,
        20,
      )
      expect(result.ended).toBe('end')
      expect(result.roundTrips).toBe(0)
      expect(result['action.roundTrip']).toBeUndefined()
      expect(stdout).toContain('0 round trips recorded.')
      expect(stdout).toMatch(
        /The app went to the background after \d+ s, before any round trip\. Start again and keep the screen on while tapping\./,
      )
    },
    30_000,
  )
})
