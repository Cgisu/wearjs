/** The site's own theme: VitePress renders the Markdown and routes, everything else is here. */
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import type { Theme } from 'vitepress'
import Layout from './components/SiteLayout.vue'
import AppIcon from './components/AppIcon.vue'
import EventList from './components/EventList.vue'
import LiveApp from './components/LiveApp.vue'
import NavCard from './components/NavCard.vue'
import PluginLinks from './components/PluginLinks.vue'
import './style.css'

export default {
  Layout,
  enhanceApp({ app }) {
    // What the home page's Markdown uses.
    app.component('AppIcon', AppIcon)
    app.component('EventList', EventList)
    app.component('LiveApp', LiveApp)
    app.component('NavCard', NavCard)
    app.component('PluginLinks', PluginLinks)
  },
} satisfies Theme
