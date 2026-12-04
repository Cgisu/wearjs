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
  data class Card(val body: List<BodyNode>) : BodyNode()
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
  val body: List<BodyNode>,
  val canGoBack: Boolean,
  /** Semantic color name → hex, overriding the built-in brand defaults. */
  val theme: Map<String, String> = emptyMap(),
  /** Monotonic id of this render, echoed with every action; null from older apps. */
  val renderId: Int? = null,
  /** Screens below this one on the JS navigation stack (0 at the root); null from older apps. */
  val depth: Int? = null,
) {
  companion object {
    /** The highest render-tree schema version this shell can draw. */
    const val SUPPORTED_VERSION = WearGenerated.SCHEMA_VERSION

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
          if (root.has("renderId") && !root.isNull("renderId")) root.getInt("renderId") else null,
          if (root.has("depth") && !root.isNull("depth")) root.getInt("depth") else null,
        )
      } catch (error: Exception) {
        // A payload from a newer schema may not parse at all; its version is
        // still readable, so the screen can say the shell needs updating.
        val version = try { JSONObject(json).getInt("version") } catch (e: Exception) { null }
        if (version != null && version > SUPPORTED_VERSION) {
          RenderPayload(version, null, emptyList(), false)
        } else {
          null
        }
      }
    }

    /**
     * The per-depth payload cache after `next` arrives: entries above its depth are
     * dropped, missing lower entries are filled with `next`, and `next` is stored at
     * its depth (index = depth). A payload without a depth clears the cache.
     */
    fun cacheLevels(current: List<RenderPayload>, next: RenderPayload): List<RenderPayload> {
      val depth = next.depth
      if (depth == null || depth < 0) return emptyList()
      val levels = current.take(depth).toMutableList()
      while (levels.size < depth) levels.add(next)
      levels.add(next)
      return levels
    }

    private fun parseBody(bodyJson: org.json.JSONArray): List<BodyNode> {
      val body = mutableListOf<BodyNode>()
      for (index in 0 until bodyJson.length()) {
        body.add(parseNode(bodyJson.getJSONObject(index)))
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

  fun update(next: RenderPayload) {
    scroll.forget(next.depth ?: -1)
    levels.value = RenderPayload.cacheLevels(levels.value, next)
    payload.value = next
  }

  fun send(handlerId: String, value: String? = null, renderId: Int? = null) {
    runtime?.sendAction(handlerId, value, renderId)
  }

  /** The protocol the script reported it does not share with this shell, if any; the mismatch screen reads it. */
  val incompatibleProtocol = mutableStateOf<String?>(null)

  /** Records that the script speaks another version of [protocol] and logs [line]. Main thread. */
  fun recordIncompatible(protocol: String, line: String) {
    incompatibleProtocol.value = protocol
    android.util.Log.e("wear", line)
  }

  /** Runs the shown screen's primary action; false when the screen has none. */
  fun runPrimaryAction(): Boolean {
    val shown = payload.value ?: return false
    val button = primaryActionOf(shown.body) ?: return false
    send(button.onTap, null, shown.renderId)
    return true
  }

  companion object {
    /** The button marked as the primary action, also inside a card. */
    fun primaryActionOf(body: List<BodyNode>): BodyNode.Button? {
      for (node in body) {
        when (node) {
          is BodyNode.Button -> if (node.primaryAction) return node
          is BodyNode.Card -> primaryActionOf(node.body)?.let { return it }
          else -> {}
        }
      }
      return null
    }
  }
}
