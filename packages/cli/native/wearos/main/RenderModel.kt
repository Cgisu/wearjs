package wearjs.shell

import androidx.compose.runtime.mutableStateOf
import java.math.BigDecimal
import java.math.RoundingMode
import org.json.JSONObject

/** Parsed mirror of the @wearjs/ui render-tree schema v1 (org.json based). */
data class ListEntry(
  val id: String,
  val label: String,
  val detail: String?,
  /** Semantic icon name drawn before the label; null from older apps. */
  val icon: String? = null,
)

/** One choice of a picker: the id it sends and the label it shows. */
data class PickerOption(val id: String, val label: String)

sealed class BodyNode {
  /** [animate] is the motion hint ([ANIMATE_VALUE]) where the renderer honours it, null elsewhere. */
  data class Text(val value: String, val role: String?, val color: String?, val animate: String? = null) : BodyNode()
  /** [animate] as for [Text]. */
  data class Metric(
    val label: String,
    val value: String,
    val unit: String?,
    val color: String?,
    val animate: String? = null,
  ) :
    BodyNode()
  data class ListView(val items: List<ListEntry>, val onSelect: String?) : BodyNode()
  data class Button(
    val label: String,
    val onTap: String,
    val role: String?,
    val icon: String? = null,
    /** The screen's primary action: the first multifunction button and the one-handed gesture run it. */
    val primaryAction: Boolean = false,
    /** Draw the glyph of [icon] alone; the label stays the content description. */
    val iconOnly: Boolean = false,
  ) :
    BodyNode()
  data class ProgressRing(val value: Double, val label: String?, val color: String?) : BodyNode()
  object Spacer : BodyNode()
  data class Toggle(val label: String, val value: Boolean, val onChange: String) : BodyNode()
  data class Card(val body: List<KeyedNode>) : BodyNode()
  /** Children top to bottom as one group; `gap` and `align` are tokens, null when omitted. */
  data class Stack(val body: List<KeyedNode>, val gap: String?, val align: String?) : BodyNode()
  /** Children side by side, or top to bottom when they do not fit; the props are tokens, null when omitted. */
  data class Row(val body: List<KeyedNode>, val gap: String?, val align: String?, val arrange: String?) :
    BodyNode()
  data class SectionHeader(val label: String) : BodyNode()
  object Divider : BodyNode()
  data class Icon(val name: String, val color: String?, val size: String?) : BodyNode()
  data class Image(
    val src: String,
    val alt: String?,
    val height: Int?,
    val fit: String?,
    val radius: Int?,
  ) : BodyNode()
  data class Slider(
    val value: Double,
    val min: Double?,
    val max: Double?,
    val step: Double?,
    val label: String?,
    val color: String?,
    val onChange: String,
  ) : BodyNode()
  data class Stepper(
    val value: Double,
    val min: Double?,
    val max: Double?,
    val step: Double?,
    val label: String?,
    val unit: String?,
    val onChange: String,
  ) : BodyNode()
  data class Chip(
    val label: String,
    val selected: Boolean,
    val icon: String?,
    val onTap: String,
  ) : BodyNode()
  /** One value chosen from [options], or from the grid of [min] to [max]; [wrap] repeats the values. */
  data class Picker(
    val label: String,
    val options: List<PickerOption>?,
    val min: Double?,
    val max: Double?,
    val step: Double?,
    val minDigits: Int?,
    val unit: String?,
    val value: String,
    val wrap: Boolean,
    val onChange: String,
  ) : BodyNode()
  /** Pickers side by side that choose the parts of one value, [separator] between them. */
  data class PickerGroup(val label: String, val separator: String?, val body: List<KeyedNode>) : BodyNode()
  /** One line of text entered with the system's remote input; [maxLength] is in UTF-16 code units. */
  data class Input(
    val value: String,
    val placeholder: String?,
    val label: String?,
    val maxLength: Int?,
    val onChange: String,
  ) : BodyNode()
  data class Unknown(val type: String) : BodyNode()

  /** The node's type as the payload names it. */
  val typeName: String
    get() = when (this) {
      is Text -> "text"
      is Metric -> "metric"
      is ListView -> "list"
      is Button -> "button"
      is ProgressRing -> "progressRing"
      Spacer -> "spacer"
      is Toggle -> "toggle"
      is Card -> "card"
      is Stack -> "stack"
      is Row -> "row"
      is SectionHeader -> "sectionHeader"
      Divider -> "divider"
      is Icon -> "icon"
      is Image -> "image"
      is Slider -> "slider"
      is Stepper -> "stepper"
      is Chip -> "chip"
      is Picker -> "picker"
      is PickerGroup -> "pickerGroup"
      is Input -> "input"
      is Unknown -> type
    }
}

/**
 * A body node with the identity the payload gave it, if any, and how it is
 * drawn while the screen is dimmed ("hide" or "placeholder", see [dimmedNode]).
 */
data class KeyedNode(val key: String?, val node: BodyNode, val dimmed: String? = null)

/** A body node with the identity it is drawn under: its key, or its position. */
data class IdentifiedNode(val identity: String, val node: BodyNode, val dimmed: String? = null)

/** The hint that draws `--` in place of the value of a text or a metric while dimmed. */
const val DIMMED_PLACEHOLDER = "placeholder"

/** The hint that keeps a node's space and draws nothing there while dimmed. */
const val DIMMED_HIDE = "hide"

/**
 * The node as it is drawn while the screen is dimmed: with the placeholder
 * hint, a text or a metric shows `--` in place of its value, the static
 * placeholder the Wear OS guidance names for live values. Every other node,
 * and every other hint, is drawn as it is.
 */
fun dimmedNode(node: BodyNode, hint: String?): BodyNode = when {
  hint != DIMMED_PLACEHOLDER -> node
  node is BodyNode.Text -> node.copy(value = "--")
  node is BodyNode.Metric -> node.copy(value = "--")
  else -> node
}

/** The motion hint of a text or a metric: a change of its value is drawn with motion. */
const val ANIMATE_VALUE = "value"

/**
 * When the renderer draws a change with motion. A payload moves
 * ([payloadMoves]) unless it is the first one drawn, its depth differs from
 * the depth of the payload drawn before it (a push, a pop, a return to a
 * covered screen), or it is the render that follows an action carrying a
 * control's value, whose control has already shown the change. A frame
 * moves ([allows]) when its payload moves, the screen is not dimmed and was
 * not dimmed in the frame before (the frame the dimmed state changes in
 * draws at once), and the system asks for no reduced motion. Each motion of
 * the renderer's own passes this gate; the payload's value is what is
 * compared, never the drawn text.
 */
object WearAnimationGate {
  fun payloadMoves(previousDepth: Int?, depth: Int, echo: Boolean): Boolean =
    previousDepth != null && previousDepth == depth && !echo

  fun allows(payloadMoves: Boolean, dimmed: Boolean, wasDimmed: Boolean, reduceMotion: Boolean): Boolean =
    payloadMoves && !dimmed && !wasDimmed && !reduceMotion
}

/** The longest key the schema allows. */
const val MAX_KEY_LENGTH = 64

/** The identity of the screen title in the lazy list. */
const val TITLE_IDENTITY = "wear:title"

/**
 * The identity of each element of a body, in order: "k:<key>" for the first
 * node with that key, "i:<index>" otherwise (no key, or a key an earlier
 * sibling already has). Unique by construction. Also used for the entries of
 * a list, with the entry ids as keys.
 */
fun rowIdentities(keys: List<String?>): List<String> {
  val seen = HashSet<String>()
  return keys.mapIndexed { index, key ->
    if (key != null && seen.add(key)) "k:" + key else "i:" + index
  }
}

/** The identities of the entries of a list: [rowIdentities] of their ids. */
fun itemIdentities(items: List<ListEntry>): List<String> = rowIdentities(items.map { it.id })

/**
 * The identities as given, except that one already used earlier becomes
 * "r:<position>", which no other identity starts with. Keys are not escaped,
 * so a node keyed "a/k:b" and entry "b" of a list keyed "a" compose the same
 * identity; a lazy list throws on a repeated key.
 */
fun uniqueIdentities(identities: List<String>): List<String> {
  val seen = HashSet<String>()
  return identities.mapIndexed { index, identity -> if (seen.add(identity)) identity else "r:" + index }
}

/** The nodes of a body with their identities. */
fun identified(body: List<KeyedNode>): List<IdentifiedNode> =
  rowIdentities(body.map { it.key }).zip(body) { identity, keyed ->
    IdentifiedNode(identity, keyed.node, keyed.dimmed)
  }

/**
 * What the layout containers hold, the rules of the render-tree schema
 * (`layout.ts` of @wearjs/ui). A row holds the listed types, at most
 * [ROW_MAX_NODES] of them besides spacers, and an image only with a height; a
 * stack holds every node except the ones it refuses, and inside a row only
 * the listed leaves.
 */
object Containment {
  val ROW_HOLDS = setOf("text", "metric", "icon", "image", "progressRing", "button", "spacer", "stack")
  val STACK_REFUSES = setOf("stack", "card", "list")
  val STACK_IN_ROW_HOLDS = setOf("text", "metric", "icon", "image", "progressRing")
  const val ROW_MAX_NODES = 3
  const val ROW_MAX_LABELLED_BUTTONS = 2
  val PICKER_GROUP_HOLDS = setOf("picker")
  const val PICKER_GROUP_MAX_NODES = 3
}

/** A button drawn as its glyph alone: iconOnly with an icon. */
fun isGlyphButton(node: BodyNode): Boolean = node is BodyNode.Button && node.iconOnly && node.icon != null

/** An image has a width of its own only with a height. */
private fun lacksHeight(node: BodyNode): Boolean = node is BodyNode.Image && node.height == null

/**
 * The children a container draws, in order, under their identities. A child
 * the container cannot hold becomes an unknown node named
 * "<type> in <container>", which the screen draws as unsupported: in a row a
 * type the row does not hold, an image without a height, and a button after
 * the second when one of the row's buttons shows its label. A row of more
 * than [Containment.ROW_MAX_NODES] nodes besides spacers draws its first ones
 * and, in place of the next, one unknown node "<n> more nodes in row" that
 * stands for the rest. [inRow] is true for a stack inside a row. A picker
 * group draws its pickers, any other child as unsupported, and after its third
 * child one placeholder "<n> more nodes in pickerGroup". A container without
 * rules (a card) draws every child.
 */
fun layoutChildren(container: String, body: List<IdentifiedNode>, inRow: Boolean = false): List<IdentifiedNode> {
  if (container == "pickerGroup") {
    val drawn = mutableListOf<IdentifiedNode>()
    for ((index, child) in body.withIndex()) {
      if (index == Containment.PICKER_GROUP_MAX_NODES) {
        val rest = body.size - index
        drawn.add(IdentifiedNode(child.identity, BodyNode.Unknown("$rest more " + (if (rest == 1) "node" else "nodes") + " in pickerGroup")))
        break
      }
      val type = child.node.typeName
      drawn.add(if (type in Containment.PICKER_GROUP_HOLDS) child else IdentifiedNode(child.identity, BodyNode.Unknown("$type in pickerGroup"), child.dimmed))
    }
    return drawn
  }
  val row = container == "row"
  if (!row && container != "stack") return body
  val buttons = body.filter { it.node is BodyNode.Button }
  val labelled = row && buttons.size > Containment.ROW_MAX_LABELLED_BUTTONS &&
    buttons.any { !isGlyphButton(it.node) }
  val drawn = mutableListOf<IdentifiedNode>()
  var nodes = 0
  var buttonCount = 0
  for ((index, child) in body.withIndex()) {
    val type = child.node.typeName
    if (row && type != "spacer") {
      nodes += 1
      if (nodes > Containment.ROW_MAX_NODES) {
        val rest = body.drop(index).count { it.node.typeName != "spacer" }
        val named = "$rest more " + (if (rest == 1) "node" else "nodes") + " in row"
        drawn.add(IdentifiedNode(child.identity, BodyNode.Unknown(named)))
        break
      }
    }
    var refused = when {
      row -> type !in Containment.ROW_HOLDS || lacksHeight(child.node)
      inRow -> type !in Containment.STACK_IN_ROW_HOLDS || lacksHeight(child.node)
      else -> type in Containment.STACK_REFUSES
    }
    if (child.node is BodyNode.Button) {
      buttonCount += 1
      if (labelled && buttonCount > Containment.ROW_MAX_LABELLED_BUTTONS) refused = true
    }
    drawn.add(if (refused) IdentifiedNode(child.identity, BodyNode.Unknown("$type in $container"), child.dimmed) else child)
  }
  return drawn
}

/** A child of a row for its plan: the width it takes on one line in its compact form, or a spacer, which has none. */
data class RowChild(val width: Double, val spacer: Boolean)

/** Where a child of a row goes: its offset from the row's start edge and its width. */
data class RowSlot(val x: Double, val width: Double)

/**
 * The row layout rule, the same in every renderer (`rowPlan` of
 * @wearjs/preview and of the watchOS shell, tested with the same table).
 * `equal` (the default, and any unknown value): the row fits when the widest
 * child fits one share, the width less the gaps divided among the children,
 * spacers counted; each child gets its share. `start`, `center`, `end`: the
 * row fits when the natural widths and one gap between each two nodes that
 * are not spacers fit; each child gets its own width, the spacers share what
 * is left (a spacer adds no gap of its own), and without a spacer the group
 * sits at the start, the centre or the end. Half a unit of excess still fits, so a
 * measurement rounded up does not stack a row. Null when the row does not fit
 * and is drawn top to bottom.
 */
fun rowPlan(width: Double, gap: Double, arrange: String?, children: List<RowChild>): List<RowSlot>? {
  if (children.isEmpty()) return emptyList()
  val tolerance = 0.5
  val gaps = gap * (children.size - 1)
  return when (arrange) {
    "start", "center", "end" -> {
      val nodes = children.filter { !it.spacer }
      val used = nodes.sumOf { it.width } + gap * maxOf(nodes.size - 1, 0)
      if (used > width + tolerance) return null
      val free = maxOf(0.0, width - used)
      val spacers = children.size - nodes.size
      var x = when {
        spacers > 0 -> 0.0
        arrange == "center" -> free / 2
        arrange == "end" -> free
        else -> 0.0
      }
      var placed = false
      children.map { child ->
        if (child.spacer) {
          RowSlot(x, free / spacers).also { x += free / spacers }
        } else {
          if (placed) x += gap
          placed = true
          RowSlot(x, child.width).also { x += child.width }
        }
      }
    }
    else -> {
      val share = (width - gaps) / children.size
      val widest = children.filter { !it.spacer }.maxOfOrNull { it.width } ?: 0.0
      if (share < 0 || widest > share + tolerance) return null
      children.indices.map { RowSlot(it * (share + gap), share) }
    }
  }
}

/**
 * The lines from which a text is a paragraph: "a paragraph — defined as three
 * or more lines of text"
 * (developer.apple.com/design/human-interface-guidelines/right-to-left).
 */
const val PARAGRAPH_LINES = 3

/**
 * The text an input node sends for the text the user confirmed: one line,
 * each line break (CR LF, LF, CR, U+2028, U+2029) turned into a space, cut to
 * [maxLength] UTF-16 code units, one unit less where the cut would split a
 * surrogate pair. A [maxLength] below 1, or none, sets no limit. The same rule
 * as `inputText` of @wearjs/ui and of the watchOS shell, tested with the same
 * table (`inputTexts`). The system's remote input has no length limit of its own.
 */
fun inputText(text: String, maxLength: Int?): String {
  val line = text.replace("\r\n", " ").replace('\n', ' ').replace('\r', ' ')
    .replace('\u2028', ' ').replace('\u2029', ' ')
  if (maxLength == null || maxLength < 1 || line.length <= maxLength) return line
  val cut = if (Character.isHighSurrogate(line[maxLength - 1])) maxLength - 1 else maxLength
  return line.substring(0, cut)
}

/**
 * The direction of a text's own words, "ltr" or "rtl", from its first strong
 * character, as the platform's text takes it (TextDirection.Content); null for
 * a text without one, such as digits and punctuation alone. The same rule as
 * `ownDirection` of the watchOS shell, tested with the same table.
 */
fun ownDirection(text: String): String? {
  var index = 0
  while (index < text.length) {
    val point = text.codePointAt(index)
    when (Character.getDirectionality(point)) {
      Character.DIRECTIONALITY_LEFT_TO_RIGHT -> return "ltr"
      Character.DIRECTIONALITY_RIGHT_TO_LEFT, Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC -> return "rtl"
    }
    index += Character.charCount(point)
  }
  return null
}

/**
 * The side the lines of a text align to, "left", "right" or "center", for its
 * `align` token in a [layout] direction ("ltr" or "rtl"), with the direction
 * of its own words ([ownDirection]) and the number of lines it lays out to.
 * Start and end follow the layout direction, so one or two lines sit with the
 * layout. A paragraph ([PARAGRAPH_LINES] or more) whose words read the other
 * way aligns to the start of its own language: "align a paragraph to match
 * its language" (developer.apple.com/design/human-interface-guidelines/right-to-left).
 * Centred text stays centred. The same rule as `lineAlign` of the watchOS
 * shell, tested with the same table.
 */
fun lineAlign(align: String, layout: String, own: String?, lines: Int): String {
  if (align != "start" && align != "end") return "center"
  if (lines >= PARAGRAPH_LINES && own != null && own != layout) return if (own == "rtl") "right" else "left"
  val startsRight = layout == "rtl"
  return if ((align == "start") == startsRight) "right" else "left"
}

/**
 * The side margin of a Wear OS list, a share of the screen width: "Side margins
 * uses a standard percentage of 5.2% across all list types"
 * (developer.android.com/design/ui/wear/guides/m2-5/components/lists).
 */
const val LIST_SIDE_MARGIN = 0.052

/**
 * The internal margin of a title, a share of the screen width: "There's an
 * added 7.3% internal margin to ensure titles don't clip" (the same page).
 */
const val TITLE_INTERNAL_MARGIN = 0.073

/** The least a row's children are scaled to near the round edge; below it they are clipped as other list content is. */
const val EDGE_MIN_SCALE = 0.5

/** A horizontal stretch, from its left to its right edge. */
data class EdgeRoom(val left: Double, val right: Double) {
  val width: Double get() = right - left
}

/**
 * The height at which the room of content between two heights is taken: its
 * edge farther from the screen's centre, moved inward by `inset`, at most to
 * its middle. A round button reaches its full width at its middle, and a
 * block of text lines in its first or last line, so the inset is about half a
 * button or a line, and a taller block is measured near its outer edge.
 */
fun roomHeight(top: Double, bottom: Double, centre: Double, inset: Double): Double {
  val middle = (top + bottom) / 2
  val reach = minOf(inset, (bottom - top) / 2)
  return if (middle >= centre) bottom - reach else top + reach
}

/**
 * The room a line of content has on a round screen at a height (screen
 * coordinates, [roomHeight]): the chord of the screen's circle there, less the
 * list's side margin on each side, centred on the screen. At the centre it is
 * the width of the list's items; toward the top and the bottom it narrows
 * with the curve.
 */
fun roundRoom(screenWidth: Double, screenHeight: Double, height: Double): EdgeRoom {
  val radius = minOf(screenWidth, screenHeight) / 2
  val centreX = screenWidth / 2
  val reach = kotlin.math.abs(height - screenHeight / 2)
  val half = if (reach >= radius) 0.0 else kotlin.math.sqrt(radius * radius - reach * reach)
  val room = maxOf(0.0, half - LIST_SIDE_MARGIN * screenWidth)
  return EdgeRoom(centreX - room, centreX + room)
}

/** Where the children of one line go: the start edge of each child's box, and the scale all of them are drawn at. */
data class EdgeFit(val xs: List<Double>, val scale: Double)

/**
 * Fits the children of one line (left to right, each its start edge and width)
 * into a room, moving them as little as possible: unchanged when they are
 * inside it; moved as a group when their span fits; otherwise the space
 * between them beyond `gap` shrinks, so a spread group gathers toward the
 * middle, up to a cluster `gap` apart; a cluster wider than the room is drawn
 * smaller about the room's centre, at [EDGE_MIN_SCALE] at least (a line
 * beyond the circle has no room and is drawn at that scale). A child keeps
 * its measured width; a scale below 1 applies to each child about its centre.
 */
fun fitLine(pieces: List<RowSlot>, gap: Double, room: EdgeRoom): EdgeFit {
  val unchanged = EdgeFit(pieces.map { it.x }, 1.0)
  if (pieces.isEmpty()) return unchanged
  val tolerance = 0.5
  val start = pieces.first().x
  val end = pieces.last().let { it.x + it.width }
  if (start >= room.left - tolerance && end <= room.right + tolerance) return unchanged
  val span = end - start
  if (span <= room.width) {
    val shift = if (start < room.left) room.left - start else room.right - end
    return EdgeFit(pieces.map { it.x + shift }, 1.0)
  }
  val tight = pieces.sumOf { it.width } + gap * (pieces.size - 1)
  val extras = pieces.zipWithNext { a, b -> maxOf(0.0, b.x - (a.x + a.width) - gap) }
  if (tight <= room.width && extras.sum() > 0) {
    // The span is wider than the room and the cluster is not, so the extras
    // are more than the room has to spare: the group then spans the room.
    val factor = minOf(1.0, (room.width - tight) / extras.sum())
    val xs = mutableListOf(room.left)
    for (index in 1 until pieces.size) {
      xs.add(xs[index - 1] + pieces[index - 1].width + gap + extras[index - 1] * factor)
    }
    return EdgeFit(xs, 1.0)
  }
  val scale = (room.width / tight).coerceIn(EDGE_MIN_SCALE, 1.0)
  val middle = (room.left + room.right) / 2
  var x = middle - tight / 2
  val xs = pieces.map { piece ->
    val centre = x + piece.width / 2
    x += piece.width + gap
    middle + (centre - middle) * scale - piece.width / 2
  }
  return EdgeFit(xs, scale)
}

/**
 * The visible part of a list as its scroll indicator reads it, in pixels: the
 * number of items, the viewport's height, the first and the last visible item
 * (index, top edge measured from the middle of the viewport, height), and the
 * padding before the first and after the last item of the list.
 */
data class ScrollWindow(
  val totalItems: Int,
  val viewportHeight: Double,
  val firstIndex: Int,
  val firstTop: Double,
  val firstSize: Double,
  val lastIndex: Int,
  val lastTop: Double,
  val lastSize: Double,
  val beforePadding: Double,
  val afterPadding: Double,
) {
  /** Whether every item is visible and all of them, below [padding], are no taller than the viewport. */
  fun fits(padding: Double): Boolean =
    firstIndex == 0 && lastIndex == totalItems - 1 &&
      lastTop + lastSize - firstTop + padding <= viewportHeight

  /**
   * The index of the first visible item and the share of it above the
   * viewport: n when the whole of item n is visible, toward n + 1 as it
   * scrolls out. The padding before the list counts as part of item 0.
   */
  val firstFraction: Double
    get() {
      val padding = if (firstIndex == 0) beforePadding else 0.0
      val hidden = (-viewportHeight / 2 - (firstTop - padding)) / maxOf(1.0, firstSize + padding)
      return firstIndex + maxOf(0.0, hidden)
    }

  /**
   * The index of the last visible item and the share of it inside the
   * viewport: n when only its top edge is visible, n + 1 when all of it is.
   * The padding after the list counts as part of the last item.
   */
  val lastFraction: Double
    get() {
      val size = lastSize + if (lastIndex == totalItems - 1) afterPadding else 0.0
      val shown = 1 - (lastTop + size - viewportHeight / 2) / maxOf(1.0, size)
      return lastIndex + minOf(1.0, shown)
    }
}

/** The least and the most of the track the thumb of a scroll indicator covers. */
const val SCROLL_THUMB_MIN = 0.3
const val SCROLL_THUMB_MAX = 0.7

/**
 * Where the thumb of a scroll indicator is, from 0 at the start of the list to
 * 1 at its end: the items above the viewport against those above and below it.
 */
fun scrollThumbPosition(window: ScrollWindow): Double {
  val above = window.firstFraction
  val below = window.totalItems - window.lastFraction
  return if (above + below == 0.0) 0.0 else above / (above + below)
}

/**
 * How much of the track the thumb covers: the share of the items that is
 * visible, from [SCROLL_THUMB_MIN] to [SCROLL_THUMB_MAX].
 */
fun scrollThumbSize(window: ScrollWindow): Double =
  ((window.lastFraction - window.firstFraction) / window.totalItems.coerceAtLeast(1))
    .coerceIn(SCROLL_THUMB_MIN, SCROLL_THUMB_MAX)

/**
 * One part of a straight scroll indicator, measured along its length: the
 * track above the thumb, the thumb or the track below it. A part longer than
 * the gap is a line from [from] to [to] with round ends; a shorter one is a
 * dot at its middle ([from] equals [to]), drawn at [strength] of the line's
 * width and opacity; at 0 it is not drawn.
 */
data class BarPart(val from: Double, val to: Double, val thumb: Boolean, val strength: Double)

/**
 * The parts of a straight scroll indicator of a length: the thumb covers
 * `size` of it at `position` (0 at the top, 1 at the bottom), the tracks the
 * rest, and `gap` is kept free between two parts (each part gives up half of
 * it at each end).
 */
fun straightBar(length: Double, gap: Double, position: Double, size: Double): List<BarPart> {
  val start = position * (1 - size)
  val bounds = listOf(0.0, start * length, (start + size) * length, length)
  return (0 until 3).map { index ->
    val from = bounds[index]
    val to = bounds[index + 1]
    val span = maxOf(0.0, to - from)
    if (span > gap) {
      BarPart(from + gap / 2, to - gap / 2, index == 1, 1.0)
    } else {
      val middle = (from + to) / 2
      BarPart(middle, middle, index == 1, if (gap > 0) span / gap else 0.0)
    }
  }
}

/**
 * Consecutive chips form one run, drawn as one wrapping row; every other node is a
 * run of its own. A run is identified by its first node.
 */
fun chipRuns(body: List<IdentifiedNode>): List<List<IdentifiedNode>> {
  val runs = mutableListOf<MutableList<IdentifiedNode>>()
  for (element in body) {
    val last = runs.lastOrNull()
    if (element.node is BodyNode.Chip && last != null && last.first().node is BodyNode.Chip) {
      last.add(element)
    } else {
      runs.add(mutableListOf(element))
    }
  }
  return runs
}

/** One item of a screen's lazy list, with the key Compose identifies it by. */
sealed class ScreenRow {
  abstract val identity: String

  data class Title(override val identity: String, val text: String) : ScreenRow()

  /**
   * An entry of a list node at the top of the body: one item per entry, with
   * the list's dimmed hint.
   */
  data class Entry(
    override val identity: String,
    val list: BodyNode.ListView,
    val entry: ListEntry,
    val dimmed: String? = null,
  ) : ScreenRow()

  /** One node, or a run of consecutive chips. */
  data class Run(override val identity: String, val nodes: List<IdentifiedNode>) : ScreenRow()

  fun withIdentity(next: String): ScreenRow = when (this) {
    is Title -> copy(identity = next)
    is Entry -> copy(identity = next)
    is Run -> copy(identity = next)
  }
}

/**
 * The items of a screen's lazy list, in order: the title ("wear:title"), one
 * item per entry of a list node at the top of the body ("<list>/k:<id>" for the
 * first entry with that id, "<list>/i:<index>" otherwise), and one item per
 * other run, identified as its first node; an identity used earlier in the
 * list becomes "r:<item index>" ([uniqueIdentities]). The saved scroll
 * position counts these items.
 */
fun screenRows(payload: RenderPayload): List<ScreenRow> {
  val rows = mutableListOf<ScreenRow>()
  payload.title?.let { rows.add(ScreenRow.Title(TITLE_IDENTITY, it)) }
  for (run in chipRuns(identified(payload.body))) {
    val first = run.first()
    val list = first.node as? BodyNode.ListView
    if (list != null) {
      val entries = itemIdentities(list.items)
      list.items.forEachIndexed { index, entry ->
        rows.add(ScreenRow.Entry(first.identity + "/" + entries[index], list, entry, first.dimmed))
      }
    } else {
      rows.add(ScreenRow.Run(first.identity, run))
    }
  }
  val identities = uniqueIdentities(rows.map { it.identity })
  return rows.mapIndexed { index, row ->
    if (row.identity == identities[index]) row else row.withIdentity(identities[index])
  }
}

/**
 * The number rules of slider, stepper and picker, the same as stepping.ts in @wearjs/ui.
 * Values are `anchor + k * step` for whole k. A slider anchors at min (default 0),
 * has max 1 and a tenth of the range as step by default, and ends at the last
 * grid value at or below max (the Wear Compose slider documents the same:
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/Slider.composable).
 * A stepper anchors at min, or at its own value without one. The text sent for
 * index k is exact decimal arithmetic rounded to the decimals of anchor and step
 * (at most 9), written without exponent or trailing zeros and with no locale,
 * so 3 * 0.1 is sent as 0.3.
 */
data class StepGrid(val anchor: Double, val step: Double, val lowest: Int?, val highest: Int?) {
  /** The index nearest to a value, kept inside the bounds. */
  fun indexOf(value: Double): Int {
    var k = Math.floor((value - anchor) / step + 0.5).toInt()
    if (highest != null && k > highest) k = highest
    if (lowest != null && k < lowest) k = lowest
    return k
  }

  /** The decimal text of the grid value at index k: what an action carries. */
  fun text(k: Int): String {
    val places = minOf(MAX_DECIMALS, maxOf(decimals(anchor), decimals(step)))
    val exact = BigDecimal.valueOf(anchor).add(BigDecimal.valueOf(step).multiply(BigDecimal(k)))
    return plain(exact.setScale(places, RoundingMode.HALF_UP))
  }

  companion object {
    const val MAX_DECIMALS = 9
    private const val TOLERANCE = 1e-9

    fun forSlider(min: Double?, max: Double?, step: Double?): StepGrid {
      val low = min ?: 0.0
      val high = max ?: 1.0
      return build(low, step ?: ((high - low) / 10), low, high)
    }

    fun forStepper(value: Double, min: Double?, max: Double?, step: Double?): StepGrid =
      build(min ?: value, step ?: 1.0, min, max)

    /** The range form of a picker: anchored at min, a step of 1 by default. */
    fun forPicker(min: Double, max: Double, step: Double?): StepGrid = build(min, step ?: 1.0, min, max)

    private fun build(anchor: Double, step: Double, min: Double?, max: Double?): StepGrid {
      val safeStep = if (step > 0 && step.isFinite()) step else 1.0
      val highest = max?.let { Math.max(0, Math.floor((it - anchor) / safeStep + TOLERANCE).toInt()) }
      return StepGrid(anchor, safeStep, if (min != null) 0 else null, highest)
    }

    /** Decimals needed to write a number, from its shortest form. */
    fun decimals(value: Double): Int =
      Math.max(0, BigDecimal.valueOf(Math.abs(value)).stripTrailingZeros().scale())

    /** Plain decimal text: at most 9 decimals, no exponent, no trailing zeros, no -0. */
    fun plain(value: BigDecimal): String {
      val rounded = value.setScale(MAX_DECIMALS, RoundingMode.HALF_UP).stripTrailingZeros()
      return if (rounded.signum() == 0) "0" else rounded.toPlainString()
    }

    /** The text of a displayed number. */
    fun display(value: Double): String = plain(BigDecimal.valueOf(value))
  }
}

/**
 * The values of a picker, the same in every renderer (`pickerColumns` in
 * render-tree-cases.ts, `PickerColumn` of the watchOS shell, `pickerColumn` of
 * @wearjs/preview): the options in order, or the grid of the range form from
 * min, by step (1 when omitted), to the last grid value at or below max (min
 * alone when max is below it), at most [MAX_VALUES] of them. A value is sent as
 * the option id or as the decimal text of the grid value; it is shown as the
 * option label, or as that text with its whole part padded with zeros to
 * minDigits and the unit after it.
 */
data class PickerColumn(
  val options: List<PickerOption>?,
  val grid: StepGrid?,
  val count: Int,
  val minDigits: Int?,
  val unit: String?,
) {
  /** What a choice of the value at index [k] sends. */
  fun value(k: Int): String = options?.get(k)?.id ?: grid?.text(k) ?: ""

  /** What the picker shows for the value at index [k]. */
  fun text(k: Int): String {
    options?.let { return it[k].label }
    val padded = pad(value(k), minDigits)
    return if (unit == null) padded else "$padded $unit"
  }

  /**
   * The index of a payload value: the first option with that id, or the grid
   * value nearest to a plain decimal, kept inside the range. Null when the
   * value is not found.
   */
  fun indexOf(value: String): Int? {
    options?.let { list -> return list.indexOfFirst { it.id == value }.takeIf { it >= 0 } }
    val grid = grid ?: return null
    if (!PLAIN_DECIMAL.matches(value)) return null
    val number = value.toDoubleOrNull() ?: return null
    return minOf(grid.indexOf(number), count - 1)
  }

  /** What a choice sends when the picker rests at index [k]: its value, or null when that is the payload's value already. */
  fun sends(k: Int, payload: String): String? = if (indexOf(payload) == k) null else value(k)

  companion object {
    /** The most values a range picker draws (`PICKER_MAX_VALUES` of the schema). */
    const val MAX_VALUES = 1000

    /** A minus sign, whole digits without a leading zero (or one zero), and an optional fraction: the text an action carries. */
    private val PLAIN_DECIMAL = Regex("^-?(0|[1-9][0-9]*)(\\.[0-9]+)?$")

    fun of(node: BodyNode.Picker): PickerColumn {
      if (node.options != null) {
        return PickerColumn(node.options, null, node.options.size, node.minDigits, node.unit)
      }
      val low = node.min ?: 0.0
      val grid = StepGrid.forPicker(low, maxOf(node.max ?: low, low), node.step)
      return PickerColumn(null, grid, minOf((grid.highest ?: 0) + 1, MAX_VALUES), node.minDigits, node.unit)
    }

    /** The whole part of a decimal text padded with zeros to [minDigits] digits, after the sign: "-5" with 2 is "-05". */
    fun pad(text: String, minDigits: Int?): String {
      if (minDigits == null) return text
      val negative = text.startsWith("-")
      val unsigned = if (negative) text.substring(1) else text
      val whole = unsigned.substringBefore('.')
      return (if (negative) "-" else "") + "0".repeat(maxOf(0, minDigits - whole.length)) + unsigned
    }
  }
}

data class RenderPayload(
  val version: Int,
  val title: String?,
  val body: List<KeyedNode>,
  val canGoBack: Boolean,
  /** Semantic color name → hex, overriding the built-in brand defaults. */
  val theme: Map<String, String> = emptyMap(),
  /** Monotonic id of this render, echoed with every action. Required. */
  val renderId: Int,
  /** Screens below this one on the JS navigation stack (0 at the root). Required. */
  val depth: Int,
) {
  /** The stack level this payload is drawn at: its depth, a negative one counting as the root. */
  val level: Int get() = maxOf(0, depth)

  /** True when the payload's schema version is the shell's; only then is it drawn. */
  val matchesSchema: Boolean get() = version == WearGenerated.SCHEMA_VERSION

  companion object {
    fun parse(json: String): RenderPayload? {
      return try {
        val root = JSONObject(json)
        val screen = root.getJSONObject("screen")
        val body = parseBody(screen.getJSONArray("body"))
        val theme = mutableMapOf<String, String>()
        root.optJSONObject("theme")?.let { themeJson ->
          for (name in themeJson.keys()) {
            theme[name] = themeJson.getString(name)
          }
        }
        RenderPayload(
          root.getInt("version"),
          screen.optString("title", null),
          body,
          root.optBoolean("canGoBack", false),
          theme,
          // Every payload of the current schema carries both; one without
          // either does not parse.
          root.getInt("renderId"),
          root.getInt("depth"),
        )
      } catch (error: Exception) {
        // A payload of another schema version may not parse at all; its
        // version is still readable, so the screen can name the mismatch.
        val version = try { JSONObject(json).getInt("version") } catch (e: Exception) { null }
        if (version != null && version != WearGenerated.SCHEMA_VERSION) {
          RenderPayload(version, null, emptyList(), false, renderId = 0, depth = 0)
        } else {
          null
        }
      }
    }

    /**
     * The per-depth payload cache after `next` arrives: entries above its level are
     * dropped, missing lower entries are filled with `next`, and `next` is stored at
     * its level (index = level).
     */
    fun cacheLevels(current: List<RenderPayload>, next: RenderPayload): List<RenderPayload> {
      val depth = next.level
      val levels = current.take(depth).toMutableList()
      while (levels.size < depth) levels.add(next)
      levels.add(next)
      return levels
    }

    /**
     * The key of a node: a string of 1 to [MAX_KEY_LENGTH] characters. Any
     * other value, a string of another length or another type, is ignored and
     * the node is identified by its position.
     */
    fun keyOf(json: JSONObject): String? =
      (json.opt("key") as? String)?.takeIf { it.length in 1..MAX_KEY_LENGTH }

    /**
     * The dimmed hint of a node: "hide", or "placeholder" on a text or a
     * metric. Any other value is ignored and the node is dimmed as every node is.
     */
    fun dimmedOf(json: JSONObject): String? = when (json.opt("dimmed")) {
      DIMMED_HIDE -> DIMMED_HIDE
      DIMMED_PLACEHOLDER -> DIMMED_PLACEHOLDER.takeIf { json.optString("type") in setOf("text", "metric") }
      else -> null
    }

    /**
     * The nodes of a body. [keyed] is true when every container above the
     * body is identified by its key (or there is none): a motion hint is kept
     * only on a node identified by its key ("k:") below such containers, the
     * nodes the renderer can follow from one render to the next. Elsewhere
     * the hint is dropped and the node is drawn without motion.
     */
    private fun parseBody(bodyJson: org.json.JSONArray, keyed: Boolean = true): List<KeyedNode> {
      val nodes = (0 until bodyJson.length()).map { bodyJson.getJSONObject(it) }
      val identities = rowIdentities(nodes.map { keyOf(it) })
      val body = mutableListOf<KeyedNode>()
      for ((index, json) in nodes.withIndex()) {
        val own = keyed && identities[index].startsWith("k:")
        body.add(KeyedNode(keyOf(json), parseNode(json, own), dimmedOf(json)))
      }
      return body
    }

    /** [keyed]: the node and every container above it are identified by their keys ([parseBody]). */
    private fun parseNode(node: JSONObject, keyed: Boolean): BodyNode = when (node.getString("type")) {
      "text" -> BodyNode.Text(
        node.getString("value"),
        node.optString("role", null),
        node.optString("color", null),
        ANIMATE_VALUE.takeIf { keyed && node.opt("animate") == ANIMATE_VALUE },
      )
      "metric" -> BodyNode.Metric(
        node.getString("label"),
        node.getString("value"),
        node.optString("unit", null),
        node.optString("color", null),
        ANIMATE_VALUE.takeIf { keyed && node.opt("animate") == ANIMATE_VALUE },
      )
      "list" -> {
        val itemsJson = node.getJSONArray("items")
        val items = mutableListOf<ListEntry>()
        for (itemIndex in 0 until itemsJson.length()) {
          val item = itemsJson.getJSONObject(itemIndex)
          items.add(
            ListEntry(
              item.getString("id"),
              item.getString("label"),
              item.optString("detail", null),
              item.optString("icon", null),
            )
          )
        }
        BodyNode.ListView(items, node.optString("onSelect", null))
      }
      "button" -> BodyNode.Button(
        node.getString("label"),
        node.getString("onTap"),
        node.optString("role", null),
        node.optString("icon", null),
        node.optBoolean("primaryAction", false),
        node.optBoolean("iconOnly", false),
      )
      "progressRing" -> BodyNode.ProgressRing(
        node.getDouble("value"),
        node.optString("label", null),
        node.optString("color", null),
      )
      "spacer" -> BodyNode.Spacer
      "toggle" -> BodyNode.Toggle(
        node.getString("label"),
        node.getBoolean("value"),
        node.getString("onChange"),
      )
      "card" -> BodyNode.Card(parseBody(node.getJSONArray("body"), keyed))
      "stack" -> BodyNode.Stack(
        parseBody(node.getJSONArray("body"), keyed),
        node.optString("gap", null),
        node.optString("align", null),
      )
      "row" -> BodyNode.Row(
        parseBody(node.getJSONArray("body"), keyed),
        node.optString("gap", null),
        node.optString("align", null),
        node.optString("arrange", null),
      )
      "sectionHeader" -> BodyNode.SectionHeader(node.getString("label"))
      "divider" -> BodyNode.Divider
      "icon" -> BodyNode.Icon(
        node.getString("name"),
        node.optString("color", null),
        node.optString("size", null),
      )
      "image" -> BodyNode.Image(
        node.getString("src"),
        node.optString("alt", null),
        if (node.has("height") && !node.isNull("height")) node.getInt("height") else null,
        node.optString("fit", null),
        if (node.has("radius") && !node.isNull("radius")) node.getInt("radius") else null,
      )
      "slider" -> BodyNode.Slider(
        node.getDouble("value"),
        if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null,
        if (node.has("max") && !node.isNull("max")) node.getDouble("max") else null,
        if (node.has("step") && !node.isNull("step")) node.getDouble("step") else null,
        node.optString("label", null),
        node.optString("color", null),
        node.getString("onChange"),
      )
      "stepper" -> BodyNode.Stepper(
        node.getDouble("value"),
        if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null,
        if (node.has("max") && !node.isNull("max")) node.getDouble("max") else null,
        if (node.has("step") && !node.isNull("step")) node.getDouble("step") else null,
        node.optString("label", null),
        node.optString("unit", null),
        node.getString("onChange"),
      )
      "chip" -> BodyNode.Chip(
        node.getString("label"),
        node.optBoolean("selected", false),
        node.optString("icon", null),
        node.getString("onTap"),
      )
      "picker" -> BodyNode.Picker(
        node.getString("label"),
        node.optJSONArray("options")?.let { optionsJson ->
          (0 until optionsJson.length()).map { optionIndex ->
            val item = optionsJson.getJSONObject(optionIndex)
            PickerOption(item.getString("id"), item.getString("label"))
          }
        },
        if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null,
        if (node.has("max") && !node.isNull("max")) node.getDouble("max") else null,
        if (node.has("step") && !node.isNull("step")) node.getDouble("step") else null,
        if (node.has("minDigits") && !node.isNull("minDigits")) node.getInt("minDigits") else null,
        node.optString("unit", null),
        node.getString("value"),
        node.optBoolean("wrap", false),
        node.getString("onChange"),
      )
      "pickerGroup" -> BodyNode.PickerGroup(
        node.getString("label"),
        node.optString("separator", null),
        parseBody(node.getJSONArray("body"), keyed),
      )
      "input" -> BodyNode.Input(
        node.getString("value"),
        node.optString("placeholder", null),
        node.optString("label", null),
        if (node.has("maxLength") && !node.isNull("maxLength")) node.getInt("maxLength") else null,
        node.getString("onChange"),
      )
      else -> BodyNode.Unknown(node.getString("type"))
    }
  }
}

/**
 * The rule every image source must satisfy before an asset is opened: the
 * pattern of the render-tree schema (`IMAGE_SRC_PATTERN`), which allows only
 * `assets/` plus plain path segments ending in .png, .jpg or .jpeg. The whole
 * string must match; `matches` is not satisfied by a trailing line break.
 */
object ImageSource {
  private val rule = Regex(__WEAR_TOKEN_IMAGE_SRC_RULE__)

  fun isValid(src: String): Boolean = rule.matches(src)
}

/**
 * A surface the renderer draws over the screen of the level on top, for the
 * node at [path] in the payloads of [depth]: the identities of the node and of
 * the containers above it, from the screen's body down ([identified]). The
 * script's stack does not change while it is open, and closing it sends no
 * action.
 */
data class OpenSurface(val depth: Int, val path: List<String>) {
  /** The value kept in saved state: the depth, then the path. */
  fun toSaved(): ArrayList<String> = arrayListOf(depth.toString()).apply { addAll(path) }

  companion object {
    /** The value [toSaved] made, or null for any other value. */
    fun fromSaved(saved: Any?): OpenSurface? {
      val list = (saved as? List<*>)?.map { it as? String ?: return null } ?: return null
      val depth = list.firstOrNull()?.toIntOrNull()?.takeIf { it >= 0 } ?: return null
      return OpenSurface(depth, list.drop(1)).takeIf { it.path.isNotEmpty() }
    }
  }
}

/** Observable state driving the Compose renderer, updated by WearRuntime. */
/**
 * The always-on screen is dimmed: the details the system gives
 * (developer.android.com/reference/androidx/wear/ambient/AmbientLifecycleObserver.AmbientDetails).
 */
data class WearDimmed(val burnIn: Boolean, val lowBit: Boolean)

class RenderModel {
  val payload = mutableStateOf<RenderPayload?>(null)

  /** The dimmed screen's details while the always-on screen is dimmed, null while it is on. */
  val dimmed = mutableStateOf<WearDimmed?>(null)

  /**
   * Whether the payload drawn now may draw its changes with motion
   * ([WearAnimationGate.payloadMoves]), set with each payload drawn.
   */
  val moves = mutableStateOf(false)

  /** An action carrying a control's value was sent after the payload drawn now. */
  private var echoPending = false

  /**
   * The latest render that arrived while the screen was dimmed. The dimmed
   * screen is drawn about once a minute, at the system's ambient update
   * ([drawHeld]), not at each render of the script. The first render, and the
   * renders the script makes for the dimming ([passRenders]), are drawn at once.
   */
  private var held: RenderPayload? = null

  /**
   * Whether renders are drawn at once although the screen is dimmed: from the
   * moment it dims ([passRenders]) until the script has handled the display
   * event and the phase that follow ([holdRenders]), so the render its onDim
   * (and onPause) makes is the one the dimmed screen shows.
   */
  private var passing = false

  /** The dimming that [passing] belongs to: a later dimming's [passRenders] outlives an earlier [holdRenders]. */
  private var passGeneration = 0

  /** Main thread. Renders are drawn at once until [holdRenders] with the number this returns. */
  fun passRenders(): Int {
    passing = true
    return ++passGeneration
  }

  /** Main thread. Renders that arrive while the screen is dimmed wait for [drawHeld], unless a later dimming passes them. */
  fun holdRenders(generation: Int) {
    if (generation == passGeneration) passing = false
  }

  /** Draws the render held while dimmed, if any. Main thread. */
  fun drawHeld() {
    val next = held ?: return
    held = null
    show(next)
  }

  /**
   * Main thread. Forgets a held render, and an input text waiting for a
   * render: the script that made them is gone (a reload, the end of the activity).
   */
  fun forgetHeld() {
    held = null
    passing = false
    waitingInput = null
  }

  /** The last payload received for each stack depth (index = depth). */
  val levels = mutableStateOf<List<RenderPayload>>(emptyList())
  var runtime: WearRuntime? = null
  /** Where each level's list is scrolled to; a plain object, never read by composition. */
  val scroll = WearScrollStore()
  /** The surface open over the screen on top, if any; not part of the saved snapshot. */
  val surface = mutableStateOf<OpenSurface?>(null)

  /** Opens a surface for the node at [path] of the screen on top. Main thread. */
  fun openSurface(path: List<String>) {
    val shown = payload.value ?: return
    surface.value = OpenSurface(shown.level, path)
  }

  /** Closes the open surface without an action. Main thread. */
  fun closeSurface() {
    surface.value = null
  }

  /**
   * The input node whose system input is open, by its level and path, while
   * the screen is drawn by this model. The renderer keeps the same value in
   * its saved state as well ([OpenSurface.toSaved]), since a result can reach
   * a recreated activity, whose model is a new one. Not state that is drawn,
   * and not part of the app's snapshot.
   */
  var openInput: OpenSurface? = null
    private set

  /**
   * A confirmed text that arrived before this model drew any render: the
   * activity was recreated while the system input was open, and the new
   * script has not rendered yet. It goes with the first render drawn
   * ([show]).
   */
  private var waitingInput: Pair<OpenSurface, String>? = null

  /**
   * Notes that the system input opens for the input node at [path] of the
   * screen on top, and returns what the renderer saves for it. Main thread.
   */
  fun beginInput(path: List<String>): OpenSurface? {
    val shown = payload.value ?: return null
    return OpenSurface(shown.level, path).also { openInput = it }
  }

  /**
   * Takes the result of the system input: [text] as confirmed, or null when
   * the input was cancelled; [saved] is the input the renderer saved, which
   * stands in when this model did not open it (a recreated activity). The
   * text is sent with the handler of the input node, looked up by its level
   * and identity path in the render drawn now, and that render's id, as
   * [inputText] makes it; nothing is sent after a cancel, or when the screen
   * on top no longer holds the node. Before the first render (the script of a
   * recreated activity is starting) the text waits for the first render drawn
   * and is looked up there. Main thread.
   */
  fun finishInput(text: String?, saved: OpenSurface? = null) {
    val open = openInput ?: saved ?: return
    openInput = null
    if (text == null) return
    val shown = payload.value
    if (shown == null) {
      waitingInput = open to text
      return
    }
    sendInput(open, text, shown)
  }

  private fun sendInput(open: OpenSurface, text: String, shown: RenderPayload) {
    if (shown.level != open.depth) return
    val node = nodeAt(shown.body, open.path) as? BodyNode.Input ?: return
    send(node.onChange, inputText(text, node.maxLength), shown.renderId)
  }

  /**
   * The payloads of the screens below the top one, ahead of the first render of
   * a restored stack. They fill the level cache and change nothing on screen.
   */
  fun seed(payloads: List<RenderPayload>) {
    levels.value = payloads
  }

  /**
   * Takes an incoming payload (main thread). After a mismatch nothing is
   * drawn; a payload of another schema version is recorded as a schema
   * mismatch instead of being drawn.
   */
  fun update(next: RenderPayload) {
    // The first render is drawn at once, also on a screen that is dimmed when
    // the app starts.
    if (dimmed.value != null && !passing && payload.value != null) {
      held = next
      return
    }
    held = null
    show(next)
  }

  private fun show(next: RenderPayload) {
    if (incompatibleProtocol.value != null) return
    if (!next.matchesSchema) {
      recordSchemaMismatch(next.version)
      return
    }
    scroll.forget(next.level)
    levels.value = RenderPayload.cacheLevels(levels.value, next)
    moves.value = WearAnimationGate.payloadMoves(payload.value?.level, next.level, echoPending)
    echoPending = false
    payload.value = next
    surface.value = surfaceAfter(surface.value, next)
    waitingInput?.let { (open, text) ->
      waitingInput = null
      sendInput(open, text, next)
    }
  }

  /**
   * A hook for the on-device tests of the screen (`PickerSurfaceShellTest`): it
   * receives every action the screen sends, before the runtime does. Only
   * tests set it; the app never does, and nothing the shell does depends on
   * it.
   */
  var onAction: ((handlerId: String, value: String?, renderId: Int?) -> Unit)? = null

  /**
   * Sends an action. [echoes]: the action carries a control's value (every
   * action with a value, and a chip's tap), so the render that follows
   * shows what the control already shows and draws without motion.
   */
  fun send(handlerId: String, value: String? = null, renderId: Int? = null, echoes: Boolean = value != null) {
    if (echoes) echoPending = true
    onAction?.invoke(handlerId, value, renderId)
    runtime?.sendAction(handlerId, value, renderId)
  }

  /**
   * The protocol the script does not share with this shell, if any: "bridge"
   * when the script reported it, "schema" when a payload of another schema
   * version arrived. The screen shows the mismatch instead of the app while it
   * is set; a reload of the script clears it.
   */
  val incompatibleProtocol = mutableStateOf<String?>(null)

  /**
   * The mismatch sentence with both versions, which a debuggable build shows.
   * Read only while [incompatibleProtocol] is set.
   */
  var incompatibleLine: String = ""
    private set

  /**
   * Records that the script speaks another version of [protocol] and logs
   * [line] (the whole sentence in a debuggable build, the protocol alone
   * otherwise). The first mismatch is kept. Main thread.
   */
  fun recordIncompatible(protocol: String, line: String) {
    if (incompatibleProtocol.value != null) return
    incompatibleLine = line
    incompatibleProtocol.value = protocol
    android.util.Log.e("wear", line)
  }

  /**
   * Records a payload of schema [version] as a schema mismatch, without a log
   * line. A render of another schema version is handled, and logged, by the
   * runtime before it reaches the model; this guard keeps any other payload of
   * another version from being drawn. Main thread.
   */
  private fun recordSchemaMismatch(version: Int) {
    incompatibleLine = WearLogPolicy.mismatch("schema", version.toString(), WearGenerated.SCHEMA_VERSION)
    incompatibleProtocol.value = "schema"
  }

  /**
   * Runs the shown screen's primary action; false when the screen has none, is
   * not drawn, or is covered by a surface.
   */
  fun runPrimaryAction(): Boolean {
    if (incompatibleProtocol.value != null || surface.value != null) return false
    val shown = payload.value ?: return false
    val button = primaryActionOf(shown.body) ?: return false
    send(button.onTap, null, shown.renderId)
    return true
  }

  companion object {
    /** What a release build shows when the script and the shell speak different protocol versions. */
    const val CANNOT_START = "This app cannot start. Update or reinstall it."

    /**
     * The text of the mismatch screen: in a debuggable build the mismatch
     * sentence ([debugText]), in a release build [CANNOT_START], without
     * versions or script text.
     */
    fun mismatchText(debuggable: Boolean, debugText: String): String =
      if (debuggable) debugText else CANNOT_START

    /**
     * The node at an identity path of [body] ([OpenSurface.path]): the child
     * with the first identity, then, inside a container, its child with the
     * next one. Null when a step finds no node.
     */
    fun nodeAt(body: List<KeyedNode>, path: List<String>): BodyNode? {
      var children = body
      var found: BodyNode? = null
      for ((index, identity) in path.withIndex()) {
        val node = identified(children).firstOrNull { it.identity == identity }?.node ?: return null
        found = node
        if (index < path.size - 1) children = childrenOf(node) ?: return null
      }
      return found
    }

    /** The body of a container node, or null for a node that holds none. */
    fun childrenOf(node: BodyNode): List<KeyedNode>? = when (node) {
      is BodyNode.Card -> node.body
      is BodyNode.Stack -> node.body
      is BodyNode.Row -> node.body
      is BodyNode.PickerGroup -> node.body
      else -> null
    }

    /**
     * The surface after [next] arrives: it stays open while the payloads of its
     * level still hold its node, and closes for a payload of another level or
     * one without the node.
     */
    fun surfaceAfter(open: OpenSurface?, next: RenderPayload): OpenSurface? =
      open?.takeIf { it.depth == next.level && opensSurface(nodeAt(next.body, it.path)) }

    /**
     * Whether a node is drawn on a surface of its own when it is opened: a
     * picker with values, or a picker group with such a picker.
     */
    fun opensSurface(node: BodyNode?): Boolean = when (node) {
      is BodyNode.Picker -> PickerColumn.of(node).count > 0
      is BodyNode.PickerGroup -> groupPickers(node).isNotEmpty()
      else -> false
    }

    /**
     * The text of a picker group's field: the value each picker it draws
     * shows, joined by the separator (a space without one). A picker without
     * values keeps its place with an empty part; a child the group cannot
     * hold has no part ([groupUnsupported]).
     */
    fun groupFieldText(group: BodyNode.PickerGroup): String =
      layoutChildren("pickerGroup", identified(group.body)).mapNotNull { (_, node) ->
        (node as? BodyNode.Picker)?.let { picker ->
          val column = PickerColumn.of(picker)
          if (column.count == 0) "" else column.text(column.indexOf(picker.value) ?: 0)
        }
      }.joinToString(group.separator ?: " ")

    /**
     * The children of a picker group drawn as unsupported, by the names
     * [layoutChildren] gives them ("text in pickerGroup", "2 more nodes in
     * pickerGroup").
     */
    fun groupUnsupported(group: BodyNode.PickerGroup): List<String> =
      layoutChildren("pickerGroup", identified(group.body)).mapNotNull { (it.node as? BodyNode.Unknown)?.type }

    /** The pickers a group draws on its surface: the ones it holds that have values, under their identities. */
    fun groupPickers(group: BodyNode.PickerGroup): List<Pair<String, BodyNode.Picker>> =
      layoutChildren("pickerGroup", identified(group.body)).mapNotNull { (identity, node) ->
        (node as? BodyNode.Picker)?.takeIf { PickerColumn.of(it).count > 0 }?.let { identity to it }
      }

    /** The button marked as the primary action, also inside a card, a stack or a row. */
    fun primaryActionOf(body: List<KeyedNode>): BodyNode.Button? {
      for (keyed in body) {
        when (val node = keyed.node) {
          is BodyNode.Button -> if (node.primaryAction) return node
          is BodyNode.Card -> primaryActionOf(node.body)?.let { return it }
          is BodyNode.Stack -> primaryActionOf(node.body)?.let { return it }
          is BodyNode.Row -> primaryActionOf(node.body)?.let { return it }
          else -> {}
        }
      }
      return null
    }
  }
}
