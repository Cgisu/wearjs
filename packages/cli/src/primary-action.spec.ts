import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { mainActivityKt, renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

/**
 * The button's primaryAction prop in the native shells: Double Tap on
 * watchOS 11 and later, the first multifunction button and the one-handed
 * gesture on Wear OS. The generated text is asserted here; the platform
 * verification steps compile it, and RenderTreeScreenshotGestureTest runs the
 * gesture's registrations on the JVM.
 */

describe('watchOS primary action', () => {
  it('decodes the prop with false as the default', () => {
    expect(renderTreeSwift).toContain(
      'label: String, onTap: String, role: String?, icon: String?, primaryAction: Bool, iconOnly: Bool)',
    )
    expect(renderTreeSwift).toContain(
      'primaryAction: try container.decodeIfPresent(Bool.self, forKey: .primaryAction) ?? false',
    )
  })

  it('gives Double Tap to the button on watchOS 11 and later only', () => {
    expect(renderTreeViewSwift).toContain(
      'case let .button(label, onTap, role, icon, primaryAction, iconOnly):',
    )
    expect(renderTreeViewSwift).toContain(
      '.modifier(PrimaryActionShortcut(enabled: primaryAction))',
    )
    expect(renderTreeViewSwift).toContain('if #available(watchOS 11.0, *) {')
    expect(renderTreeViewSwift).toContain(
      'content.handGestureShortcut(.primaryAction, isEnabled: enabled)',
    )
  })
})

describe('Wear OS primary action', () => {
  const model = renderModelKt('com.example.app')

  it('parses the prop with false as the default', () => {
    expect(model).toContain('val primaryAction: Boolean = false,')
    expect(model).toContain('node.optBoolean("primaryAction", false),')
  })

  it('runs the primary action from the first multifunction button and passes other keys on', () => {
    const activity = mainActivityKt('com.example.app')
    expect(activity).toContain('import android.view.KeyEvent')
    expect(activity).toContain(
      'if (keyCode == KeyEvent.KEYCODE_STEM_1 && event.repeatCount == 0 && model.runPrimaryAction()) {',
    )
    expect(activity).toContain('return super.onKeyDown(keyCode, event)')
    expect(model).toContain('fun runPrimaryAction(): Boolean {')
    expect(model).toContain('send(button.onTap, null, shown.renderId)')
    expect(model).toContain('is BodyNode.Card -> primaryActionOf(node.body)?.let { return it }')
    expect(model).toContain('is BodyNode.Row -> primaryActionOf(node.body)?.let { return it }')
  })

  it('gives the one-handed gesture to each form of the button, before the list', () => {
    const screen = renderTreeScreenKt('com.example.app')
    const button = screen.slice(screen.indexOf('private fun ButtonNode('))
    expect(button.match(/\.pressedByGesture\(node, gesture, source, press\)/g)).toHaveLength(3)
    expect(button.match(/interactionSource = source,/g)).toHaveLength(3)
    // Each form shows the gesture's hint in place of its content, asked for when
    // the system reports the gesture available.
    expect(button.match(/GestureHint\(gesture[,)]/g)).toHaveLength(3)
    expect(screen).toContain(
      'OneHandedGestureClickIndicator(gesture.configuration, gesture.hint, modifier)',
    )
    expect(screen).toContain(
      'onGestureAvailable = { scope.launch { gesture.hint.showIndicator() } },',
    )
    expect(screen).toContain('priority = OneHandedGesturePriority.Clickable,')
    expect(screen).toContain('priority = OneHandedGesturePriority.Scrollable,')
    expect(screen).toContain(
      'LocalOneHandedGestureEnabled provides (onTop && LocalDimmed.current == null)',
    )
  })

  it('tests the parse and the lookup on the JVM', () => {
    const tests = renderTreeParseTestKt('com.example.app')
    expect(tests).toContain('assertTrue(button.primaryAction)')
    expect(tests).toContain('fun thePrimaryActionIsFoundAlsoInsideACard()')
  })
})
