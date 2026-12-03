import {
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearRuntimeSwift,
} from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'
import { renderInteractionUITestsSwift } from './platforms/watchos-swift-tests'

describe('watchOS stack mirroring', () => {
  it('decodes the stack depth and caches one payload per depth', () => {
    expect(renderTreeSwift).toContain('let depth: Int?')
    expect(renderModelSwift).toContain('@Published private(set) var levels: [RenderPayload]')
    expect(renderTreeSwift).toContain('while next.count < depth { next.append(incoming) }')
    expect(renderTreeSwift).toContain('levels.prefix(depth)')
    expect(renderModelSwift).toContain('levels = RenderPayload.cacheLevels(levels, incoming)')
    expect(wearRuntimeSwift()).toContain('self.model.apply(payload)')
  })

  it('mirrors the stack with a NavigationStack path in depth mode', () => {
    expect(renderTreeViewSwift).toContain('NavigationStack(\n          path: Binding(')
    expect(renderTreeViewSwift).toContain('.navigationDestination(for: Int.self)')
    expect(renderTreeViewSwift).toContain('LevelView(model: model, level: level)')
    expect(renderTreeViewSwift).toContain('@ObservedObject var model: RenderModel')
    expect(renderModelSwift).toContain('Array(1...depth)')
  })

  it('sends __back from the path setter once per popped level, not from payloads', () => {
    expect(renderTreeViewSwift).toContain('set: { model.userSetPath($0) }')
    expect(renderModelSwift).toContain('for _ in 0..<popped { send(handlerId: "__back") }')
    expect(renderModelSwift).toContain('guard newPath != path else { return }')
    const apply = renderModelSwift.slice(
      renderModelSwift.indexOf('func apply('),
      renderModelSwift.indexOf('func userSetPath('),
    )
    expect(apply).not.toContain('send(')
  })

  it('draws the chevron only in the single-screen fallback', () => {
    const fallback = renderTreeViewSwift.indexOf('private func singleScreen')
    const chevron = renderTreeViewSwift.indexOf('chevron.backward')
    expect(fallback).toBeGreaterThan(0)
    expect(chevron).toBeGreaterThan(fallback)
    expect(renderTreeViewSwift.match(/chevron\.backward/g)).toHaveLength(1)
    expect(renderTreeViewSwift).toContain('if payload.depth != nil')
  })
})

describe('Wear OS stack mirroring', () => {
  const screen = renderTreeScreenKt('com.example.a')

  it('parses depth as an optional Int and caches payloads per depth', () => {
    const model = renderModelKt('com.example.a')
    expect(model).toContain('val depth: Int? = null')
    expect(model).toContain('root.has("depth") && !root.isNull("depth")')
    expect(model).toContain('fun cacheLevels(')
    expect(model).toContain('RenderPayload.cacheLevels(levels.value, next)')
  })

  it('handles system back and swipe-to-dismiss', () => {
    expect(screen).toContain('import androidx.activity.compose.BackHandler')
    expect(screen).toContain('BackHandler(enabled = depth > 0) { model.send("__back") }')
    expect(screen).toContain('SwipeToDismissBox(')
    expect(screen).toContain('onDismissed = { model.send("__back") }')
    expect(screen).toContain('backgroundKey = depth - 1')
    expect(screen).toContain('contentKey = depth')
    expect(screen).toContain('hasBackground = depth > 0')
    expect(screen).toContain('model.levels.value.getOrNull(depth - 1)')
  })

  it('keeps one list state per depth', () => {
    expect(screen).toContain('mutableMapOf<Int, ScalingLazyListState>()')
    expect(screen).toContain('listStates.keys.removeAll { it > depth }')
    expect(screen).toContain('listStates.getOrPut(level) {')
  })

  it('shows the in-list Back button only without a depth', () => {
    expect(screen).toContain('showBackButton = true')
    expect(screen).toContain('showBackButton = false')
    expect(screen).toContain('if (showBackButton && payload.canGoBack)')
    expect(screen.match(/Text\("Back"\)/g)).toHaveLength(1)
  })

  it('covers depth and the level cache in the parser tests', () => {
    const tests = renderTreeParseTestKt('com.example.a')
    expect(tests).toContain('parsesDepthWhenPresentAndNullWhenAbsent')
    expect(tests).toContain('cacheLevelsKeepsOnePayloadPerDepth')
  })
})

describe('watchOS UI test template', () => {
  it('drives the system back button and the edge swipe', () => {
    expect(renderInteractionUITestsSwift).toContain('testSystemBackAndEdgeSwipePopTheJsStack')
    expect(renderInteractionUITestsSwift).toContain('app.navigationBars.buttons.firstMatch')
    // The drag starts on the screen edge; a swipe from the middle is not a pop.
    expect(renderInteractionUITestsSwift).toContain('CGVector(dx: 0.0, dy: 0.5)')
  })
})
