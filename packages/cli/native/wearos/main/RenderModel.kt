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

sealed class BodyNode {
  data class Text(val value: String, val role: String?, val color: String?) : BodyNode()
  data class Metric(val label: String, val value: String, val unit: String?, val color: String?) :
    BodyNode()
  data class ListView(val items: List<ListEntry>, val onSelect: String?) : BodyNode()
  data class Button(
    val label: String,
    val onTap: String,
    val role: String?,
    val icon: String? = null,
    /** The screen's primary action: the first multifunction button runs it. */
    val primaryAction: Boolean = false,
  ) :
    BodyNode()
  data class ProgressRing(val value: Double, val label: String?, val color: String?) : BodyNode()
  object Spacer : BodyNode()
  data class Toggle(val label: String, val value: Boolean, val onChange: String) : BodyNode()
  data class Card(val body: List<KeyedNode>) : BodyNode()
  /** Children top to bottom as one group; `gap` and `align` are tokens, null when omitted. */
  data class Stack(val body: List<KeyedNode>, val gap: String?, val align: String?) : BodyNode()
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
      is SectionHeader -> "sectionHeader"
      Divider -> "divider"
      is Icon -> "icon"
      is Image -> "image"
      is Slider -> "slider"
      is Stepper -> "stepper"
      is Chip -> "chip"
      is Unknown -> type
    }
}

/** A body node with the identity the payload gave it, if any. */
data class KeyedNode(val key: String?, val node: BodyNode)

/** A body node with the identity it is drawn under: its key, or its position. */
data class IdentifiedNode(val identity: String, val node: BodyNode)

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
  rowIdentities(body.map { it.key }).zip(body) { identity, keyed -> IdentifiedNode(identity, keyed.node) }

/**
 * What the layout containers hold, the rules of the render-tree schema
 * (`layout.ts` of @wearjs/ui). A stack holds every node except the ones it
 * refuses.
 */
object Containment {
  val STACK_REFUSES = setOf("stack", "card", "list")
}

/**
 * The children a container draws, in order, under their identities: a child
 * the container cannot hold becomes an unknown node named "<type> in <container>",
 * which the screen draws as unsupported. A container without rules (a card)
 * draws every child.
 */
fun layoutChildren(container: String, body: List<IdentifiedNode>): List<IdentifiedNode> {
  if (container != "stack") return body
  return body.map { child ->
    val type = child.node.typeName
    if (type in Containment.STACK_REFUSES) IdentifiedNode(child.identity, BodyNode.Unknown("$type in stack")) else child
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

  /** An entry of a list node at the top of the body: one item per entry. */
  data class Entry(override val identity: String, val list: BodyNode.ListView, val entry: ListEntry) :
    ScreenRow()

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
        rows.add(ScreenRow.Entry(first.identity + "/" + entries[index], list, entry))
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
 * The number rules of slider and stepper, the same as stepping.ts in @wearjs/ui.
 * Values are `anchor + k * step` for whole k. A slider anchors at min (default 0),
 * has max 1 and a tenth of the range as step by default, and ends at the last
 * grid value at or below max (the Wear Compose slider documents the same:
 * developer.android.com/reference/kotlin/androidx/wear/compose/material/InlineSlider.composable).
 * A stepper anchors at min, or at its own value without one. The text sent for
 * index k is exact decimal arithmetic rounded to the decimals of anchor and step
 * (at most 9), written without exponent or trailing zeros and with no locale,
 * so 3 * 0.1 is sent as 0.3.
 */
class StepGrid(val anchor: Double, val step: Double, val lowest: Int?, val highest: Int?) {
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

    private fun parseBody(bodyJson: org.json.JSONArray): List<KeyedNode> {
      val body = mutableListOf<KeyedNode>()
      for (index in 0 until bodyJson.length()) {
        val json = bodyJson.getJSONObject(index)
        body.add(KeyedNode(keyOf(json), parseNode(json)))
      }
      return body
    }

    private fun parseNode(node: JSONObject): BodyNode = when (node.getString("type")) {
      "text" -> BodyNode.Text(
        node.getString("value"),
        node.optString("role", null),
        node.optString("color", null),
      )
      "metric" -> BodyNode.Metric(
        node.getString("label"),
        node.getString("value"),
        node.optString("unit", null),
        node.optString("color", null),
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
      "card" -> BodyNode.Card(parseBody(node.getJSONArray("body")))
      "stack" -> BodyNode.Stack(
        parseBody(node.getJSONArray("body")),
        node.optString("gap", null),
        node.optString("align", null),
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

/** Observable state driving the Compose renderer, updated by WearRuntime. */
class RenderModel {
  val payload = mutableStateOf<RenderPayload?>(null)
  /** The last payload received for each stack depth (index = depth). */
  val levels = mutableStateOf<List<RenderPayload>>(emptyList())
  var runtime: WearRuntime? = null
  /** Where each level's list is scrolled to; a plain object, never read by composition. */
  val scroll = WearScrollStore()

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
    if (incompatibleProtocol.value != null) return
    if (!next.matchesSchema) {
      recordSchemaMismatch(next.version)
      return
    }
    scroll.forget(next.level)
    levels.value = RenderPayload.cacheLevels(levels.value, next)
    payload.value = next
  }

  fun send(handlerId: String, value: String? = null, renderId: Int? = null) {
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

  /** Runs the shown screen's primary action; false when the screen has none or is not drawn. */
  fun runPrimaryAction(): Boolean {
    if (incompatibleProtocol.value != null) return false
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

    /** The button marked as the primary action, also inside a card or a stack. */
    fun primaryActionOf(body: List<KeyedNode>): BodyNode.Button? {
      for (keyed in body) {
        when (val node = keyed.node) {
          is BodyNode.Button -> if (node.primaryAction) return node
          is BodyNode.Card -> primaryActionOf(node.body)?.let { return it }
          is BodyNode.Stack -> primaryActionOf(node.body)?.let { return it }
          else -> {}
        }
      }
      return null
    }
  }
}
