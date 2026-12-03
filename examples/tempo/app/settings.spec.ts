import { WearError } from '@wearjs/core'
import { accentOf, ACCENTS } from './theme'
import { parseSettings, savedSettings, settings } from './stores'
import { sessionNote } from './breathe'

describe('settings kept between launches', () => {
  it('saves the choices and leaves out what the watch answered', () => {
    expect(JSON.parse(savedSettings(settings.getState()))).toEqual({
      voice: true,
      haptics: true,
      voiceRate: 1,
      accent: 'lime',
      breathPattern: 'calm',
      breathMinutes: 3,
    })
  })

  it('reads back what was saved', () => {
    expect(
      parseSettings({
        voice: false,
        haptics: false,
        voiceRate: 1.5,
        accent: 'coral',
        breathPattern: 'sleep',
        breathMinutes: 5,
      }),
    ).toEqual({
      voice: false,
      haptics: false,
      voiceRate: 1.5,
      accent: 'coral',
      breathPattern: 'sleep',
      breathMinutes: 5,
    })
  })

  it('keeps the default of a value that is missing or out of range', () => {
    expect(
      parseSettings({ voiceRate: 9, accent: 'pink', breathPattern: 3, breathMinutes: 0 }),
    ).toEqual({
      voice: true,
      haptics: true,
      voiceRate: 1,
      accent: 'lime',
      breathPattern: 'calm',
      breathMinutes: 3,
    })
  })
})

describe('accents', () => {
  it('has the four accents of the palette, Lime first', () => {
    expect(ACCENTS.map(accent => [accent.label, accent.color])).toEqual([
      ['Lime', '#4DDC8C'],
      ['Coral', '#FF8C42'],
      ['Sky', '#5CC8FF'],
      ['Violet', '#B69CFF'],
    ])
    expect(accentOf('nope').id).toBe('lime')
  })
})

describe('sessionNote', () => {
  it('says why there is no session, by the error code', () => {
    expect(sessionNote(new WearError('Sessions is disabled', 'DISABLED'))).toBe(
      'Sessions are off in this build: keep the screen on.',
    )
    expect(sessionNote(new WearError('no session', 'UNAVAILABLE'))).toBe(
      'This watch keeps no session: keep the screen on.',
    )
    expect(sessionNote(new Error('busy'))).toBe('The session did not start: keep the screen on.')
  })
})
