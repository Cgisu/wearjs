// The default theme, with a screenshot of the showcase app under the home
// page's hero. The picture is imported, so the build gives it a hashed name.
import DefaultTheme from 'vitepress/theme'
import { h } from 'vue'
import today from '../../assets/screenshots/tempo-today.png'
import './custom.css'

const shot = () =>
  h('figure', { class: 'home-shot' }, [
    h('img', {
      src: today,
      width: 1400,
      height: 760,
      alt: 'Today on the Apple Watch simulator and on the Wear OS emulator: the week-goal ring at 62% with the caption Week goal, 3.1 of 5 km.',
    }),
    h(
      'figcaption',
      'Tempo, the showcase app: SwiftUI on the Apple Watch simulator, Compose on the Wear OS emulator.',
    ),
  ])

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, { 'home-hero-after': shot }),
}
