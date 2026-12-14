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
  it('decodes the stack depth as a required Int and caches one payload per depth', () => {
    expect(renderTreeSwift).toContain('  let depth: Int\n')
    expect(renderTreeSwift).not.toContain('let depth: Int?')
    // A negative depth counts as the root.
    expect(renderTreeSwift).toContain('var level: Int { max(depth, 0) }')
    expect(renderTreeSwift).toContain('let depth = incoming.level')
    expect(renderModelSwift).toContain('@Published private(set) var levels: [RenderPayload]')
    expect(renderTreeSwift).toContain('while next.count < depth { next.append(incoming) }')
    expect(renderTreeSwift).toContain('levels.prefix(depth)')
    expect(renderModelSwift).toContain('levels = RenderPayload.cacheLevels(levels, incoming)')
    expect(wearRuntimeSwift()).toContain('self.model.apply(payload)')
  })

  it('mirrors the stack with a NavigationStack path for every payload', () => {
    expect(renderTreeViewSwift).toContain('NavigationStack(\n            path: Binding(')
    // The one NavigationStack of the view: no other one draws a payload.
    expect(renderTreeViewSwift.match(/NavigationStack/g)).toHaveLength(1)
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

  it('has no screen of its own for a payload without a depth, and no back control of its own', () => {
    expect(renderTreeViewSwift).not.toContain('singleScreen')
    expect(renderTreeViewSwift).not.toContain('chevron.backward')
    expect(renderTreeViewSwift).not.toContain('depth != nil')
    // Back is the system back button and edge swipe of the NavigationStack:
    // the view itself never sends __back.
    expect(renderTreeViewSwift).not.toContain('__back')
    // The view's three states: the mismatch screen, the stack, the first render pending.
    const body = renderTreeViewSwift.slice(
      renderTreeViewSwift.indexOf('struct RenderTreeView: View {'),
      renderTreeViewSwift.indexOf('private struct MismatchScreen'),
    )
    expect(body.indexOf('if model.incompatibleProtocol != nil {')).toBeGreaterThan(0)
    expect(body.indexOf('} else if model.payload != nil {')).toBeGreaterThan(
      body.indexOf('if model.incompatibleProtocol != nil {'),
    )
    expect(body.indexOf('ProgressView()')).toBeGreaterThan(body.indexOf('NavigationStack('))
  })
})

describe('Wear OS stack mirroring', () => {
  const screen = renderTreeScreenKt('com.example.a')

  it('parses depth as a required Int and caches payloads per depth', () => {
    const model = renderModelKt('com.example.a')
    expect(model).toContain('  val depth: Int,\n')
    expect(model).not.toContain('val depth: Int?')
    expect(model).toContain('root.getInt("depth"),')
    expect(model).not.toContain('root.has("depth")')
    // A negative depth counts as the root.
    expect(model).toContain('val level: Int get() = maxOf(0, depth)')
    expect(screen).toContain('val depth = payload.level')
    expect(model).toContain('fun cacheLevels(')
    expect(model).toContain('RenderPayload.cacheLevels(levels.value, next)')
  })

  it('handles system back and swipe-to-dismiss', () => {
    expect(screen).toContain('import androidx.activity.compose.BackHandler')
    expect(screen).toContain('BackHandler(enabled = depth > 0) { model.send("__back") }')
    expect(screen).toContain('SwipeToDismissBox(')
    expect(screen).toContain(
      'onDismissed = { if (open != null) model.closeSurface() else model.send("__back") }',
    )
    expect(screen).toContain('backgroundKey = if (open != null) depth else depth - 1')
    expect(screen).toContain('contentKey = if (open != null) SurfaceKey(open.path) else depth')
    expect(screen).toContain('userSwipeEnabled = open != null || depth > 0,')
    expect(screen).toContain('model.levels.value.getOrNull(depth - 1)')
  })

  it('draws an open surface over the screen of the same level, closed by back and the swipe', () => {
    const model = renderModelKt('com.example.a')
    expect(screen).toContain('val open = model.surface.value?.takeIf { it.depth == depth }')
    // The surface's back handler is composed after the screen's, inside the box.
    const surface = screen.slice(screen.indexOf('private fun RenderSurface('))
    expect(surface.indexOf('BackHandler { model.closeSurface() }')).toBeGreaterThan(0)
    expect(screen.indexOf('BackHandler(enabled = depth > 0)')).toBeLessThan(
      screen.indexOf('RenderSurface(open, payload, model)'),
    )
    // Under the surface the box shows the same level, not the one below.
    expect(screen).toContain('val level = if (isBackground && open == null) depth - 1 else depth')
    // The model keeps the surface while the level's payloads hold its node,
    // and a surface takes the primary action's button away from the screen.
    expect(model).toContain('surface.value = surfaceAfter(surface.value, next)')
    expect(model).toContain(
      'if (incompatibleProtocol.value != null || surface.value != null) return false',
    )
    // Each node is composed with its identity path, the address of a surface.
    expect(screen).toContain('LocalNodePath provides listOf(row.nodes.first().identity)')
    expect(screen).toContain('LocalNodePath provides path + run.first().identity')
    expect(screen).toContain('LocalNodePath provides path + identity')
  })

  it('keeps one list state per depth', () => {
    expect(screen).toContain('mutableMapOf<Int, LevelList>()')
    expect(screen).toContain('lists.keys.removeAll { it > depth }')
    expect(screen).toContain('lists.getOrPut(level) {')
  })

  it('has no in-list Back button: back is system back and swipe-to-dismiss alone', () => {
    expect(screen).not.toContain('showBackButton')
    expect(screen).not.toContain('Text("Back")')
    expect(screen).not.toContain('payload.canGoBack')
    // __back is sent from the two system paths only.
    expect(screen.match(/"__back"/g)).toHaveLength(2)
    // Every screen is drawn by one call, inside the stack.
    expect(screen.match(/RenderScreenList\(/g)).toHaveLength(2)
    expect(screen).toContain('val onTop = !isBackground && open == null')
    expect(screen).toContain('RenderScreenList(screen, model, list, tagged = onTop)')
  })

  it('covers depth and the level cache in the parser tests', () => {
    const tests = renderTreeParseTestKt('com.example.a')
    expect(tests).toContain('fun parsesRenderIdAndDepth()')
    expect(tests).toContain('fun aPayloadWithoutRenderIdOrDepthDoesNotDecode()')
    expect(tests).toContain('fun cacheLevelsKeepsOnePayloadPerDepth()')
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
