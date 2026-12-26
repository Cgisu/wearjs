import type { DeviceTarget, PageTarget } from './page-model'
import { pageStatus, stageNote } from './page-status'

const web: PageTarget = { kind: 'web' }
const device = (session: Partial<DeviceTarget> = {}): PageTarget => ({
  kind: 'device',
  session: { id: 's1', platform: 'watchos', status: 'connected', ...session },
})

describe('the status in the bar of the page', () => {
  it('says which app is on show', () => {
    expect(pageStatus({ link: 'open', buildFailed: false, target: web })).toEqual({
      text: 'Running on this computer',
      kind: 'info',
    })
    expect(pageStatus({ link: 'none', buildFailed: false, target: web }).kind).toBe('info')
    expect(pageStatus({ link: 'open', buildFailed: false, target: device() })).toEqual({
      text: 'Live from your watch',
      kind: 'ok',
    })
    expect(
      pageStatus({ link: 'open', buildFailed: false, target: device({ status: 'idle' }) }).kind,
    ).toBe('warn')
    expect(
      pageStatus({ link: 'open', buildFailed: false, target: device({ replay: true }) }).text,
    ).toBe('Replay of a recording')
  })

  it('says first what keeps the page from being up to date', () => {
    expect(pageStatus({ link: 'lost', buildFailed: true, target: device() }).kind).toBe('warn')
    expect(pageStatus({ link: 'open', buildFailed: true, target: device() })).toEqual({
      text: 'Build failed',
      kind: 'error',
    })
    expect(pageStatus({ link: 'connecting', buildFailed: false, target: web }).kind).toBe('warn')
  })

  it('has a sentence for the watch on the stage', () => {
    const notes = [web, device(), device({ status: 'idle' }), device({ replay: true })].map(
      target => stageNote(target),
    )
    expect(new Set(notes).size).toBe(4)
    expect(stageNote(web)).toContain('not on a watch')
  })
})
