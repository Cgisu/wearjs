package wearjs.shell

import android.animation.ValueAnimator
import android.app.Activity
import android.app.RemoteInput
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.AssetManager
import android.view.inputmethod.EditorInfo
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.wear.input.RemoteInputIntentHelper
import androidx.wear.input.wearableExtender
import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.activity.compose.BackHandler
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.positionInWindow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.AppScaffold
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonColors
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.ColorScheme
import androidx.wear.compose.material3.CompactButton
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.IconButton
import androidx.wear.compose.material3.IconButtonColors
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Picker
import androidx.wear.compose.material3.PickerGroup
import androidx.wear.compose.material3.PickerState
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.ScrollIndicator
import androidx.wear.compose.material3.ScrollIndicatorDefaults
import androidx.wear.compose.material3.Slider
import androidx.wear.compose.material3.SliderColors
import androidx.wear.compose.material3.SliderDefaults
import androidx.wear.compose.material3.SwipeToDismissBox
import androidx.wear.compose.material3.SwitchButton
import androidx.wear.compose.material3.SwitchButtonColors
import androidx.wear.compose.material3.SwitchButtonDefaults
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TimeSource
import androidx.wear.compose.material3.TimeText
import androidx.wear.compose.material3.TimeTextDefaults
import androidx.wear.compose.material3.Typography
import androidx.wear.compose.material3.drawCircularProgressIndicator
import androidx.wear.compose.material3.onehandedgesture.LocalOneHandedGestureEnabled
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureAction
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureClickIndicator
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureClickIndicatorState
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureConfiguration
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureDefaults
import androidx.wear.compose.material3.onehandedgesture.OneHandedGesturePriority
import androidx.wear.compose.material3.onehandedgesture.oneHandedGesture
import androidx.wear.compose.material3.onehandedgesture.rememberOneHandedGestureConfiguration
import androidx.wear.compose.foundation.LocalReduceMotion
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListAnchorType
import androidx.wear.compose.foundation.lazy.ScalingLazyListItemInfo
import androidx.wear.compose.foundation.lazy.ScalingLazyListState
import kotlin.math.ceil
import kotlin.math.roundToInt

// Brand palette — the single green accent shared with the wear.js site.
private val BrandGreen = Color(0xFF4DF08C)
private val BrandGreenOn = Color(0xFF04120A)
private val BrandMuted = Color(0xFF9A9AA2)
private val BrandText = Color(0xFFEDEDF0)
private val BrandCritical = Color(0xFFF0645A)

/**
 * The shell's colour scheme (Wear Material 3 ColorScheme,
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/ColorScheme):
 * every role is set, on black, with the brand green as the primary, so no
 * colour of the library's baseline scheme is drawn beside the brand's. The
 * scheme is fixed: the app's theme names no dynamic colour.
 */
private val wearColors = ColorScheme(
  primary = BrandGreen,
  primaryDim = Color(0xFF3CC873),
  primaryContainer = Color(0xFF0E4A28),
  onPrimary = BrandGreenOn,
  onPrimaryContainer = Color(0xFFC9FADB),
  secondary = Color(0xFFBFD8C8),
  secondaryDim = Color(0xFFA2BBAB),
  secondaryContainer = Color(0xFF26352C),
  onSecondary = Color(0xFF0B1A11),
  onSecondaryContainer = Color(0xFFDCEEE2),
  tertiary = Color(0xFF9CD3E2),
  tertiaryDim = Color(0xFF80B6C5),
  tertiaryContainer = Color(0xFF1D4550),
  onTertiary = Color(0xFF04161B),
  onTertiaryContainer = Color(0xFFD3F0F7),
  surfaceContainerLow = Color(0xFF111214),
  surfaceContainer = Color(0xFF1C1E22),
  surfaceContainerHigh = Color(0xFF2A2C31),
  onSurface = BrandText,
  onSurfaceVariant = BrandMuted,
  outline = Color(0xFF6E6E76),
  outlineVariant = Color(0xFF3A3B40),
  background = Color.Black,
  onBackground = BrandText,
  error = BrandCritical,
  errorDim = Color(0xFFC8524A),
  errorContainer = Color(0xFF5C1F1A),
  onError = Color(0xFF1A0504),
  onErrorContainer = Color(0xFFFBD9D6),
)

/**
 * The shell's colours with the app's accent, when it sets one, as the brand
 * primary: the primary roles are taken from it, so a filled button, a switch
 * and a slider draw the accent.
 */
private fun themedColors(theme: Map<String, String>): ColorScheme =
  themeColor(theme, "accent")?.let { accent ->
    wearColors.copy(
      primary = accent,
      primaryDim = lerp(accent, Color.Black, 0.2f),
      primaryContainer = lerp(accent, Color.Black, 0.7f),
      onPrimaryContainer = lerp(accent, Color.White, 0.8f),
    )
  } ?: wearColors

/**
 * The dimmed screen of the always-on display, or null while the screen is on.
 * Provided by [RenderTreeScreen] from [RenderModel.dimmed].
 */
private val LocalDimmed = compositionLocalOf<WearDimmed?> { null }

/**
 * Whether a change drawn in this frame may move ([WearAnimationGate.allows]):
 * provided by [RenderTreeScreen] from the payload, the dimmed state of this
 * frame and of the frame before, and the system's motion settings.
 */
private val LocalMotion = compositionLocalOf { false }

/**
 * A colour toned down for the dimmed screen. With a low-bit display, white:
 * the screen draws few colours, and a plain colour has no blended edge of
 * the renderer's own (Compose names no anti-aliasing switch for text and
 * shapes; developer.android.com/training/wearables/views/always-on).
 */
private fun dimmedTone(color: Color, dimmed: WearDimmed): Color =
  if (dimmed.lowBit) Color.White else lerp(color, Color.Black, 0.3f)

/** The outline of a control while dimmed: grey, or white on a low-bit display. */
private fun dimmedOutline(dimmed: WearDimmed): Color =
  if (dimmed.lowBit) Color.White else Color(0xFF6E6E76)

/**
 * The shell's colours while dimmed: a black background and black surfaces,
 * at least 85% of the screen black as the Wear OS guidance asks, and the
 * accent toned down.
 */
private fun dimmedColors(colors: ColorScheme, dimmed: WearDimmed): ColorScheme = colors.copy(
  primary = dimmedTone(colors.primary, dimmed),
  primaryDim = dimmedTone(colors.primaryDim, dimmed),
  surfaceContainerLow = Color.Black,
  surfaceContainer = Color.Black,
  surfaceContainerHigh = Color.Black,
  background = Color.Black,
  onSurfaceVariant = if (dimmed.lowBit) Color.White else colors.onSurfaceVariant,
)

/** The content of an outlined control while dimmed: its outline's colour, or the text colour. */
@Composable
private fun dimmedContent(outline: Color?, dimmed: WearDimmed): Color =
  outline ?: if (dimmed.lowBit) Color.White else MaterialTheme.colorScheme.onBackground

/** A button's colours: as given while the screen is on, an outline on black while it is dimmed. */
@Composable
private fun buttonColorsFor(normal: ButtonColors, outline: Color?): ButtonColors {
  val dimmed = LocalDimmed.current ?: return normal
  val content = dimmedContent(outline, dimmed)
  return ButtonDefaults.outlinedButtonColors(
    contentColor = content,
    secondaryContentColor = content,
    iconColor = content,
  )
}

/** A button's border: none while the screen is on, a thin outline while it is dimmed. */
@Composable
private fun buttonBorderFor(outline: Color?): BorderStroke? {
  val dimmed = LocalDimmed.current ?: return null
  return ButtonDefaults.outlinedButtonBorder(enabled = true, borderColor = outline ?: dimmedOutline(dimmed))
}

/**
 * A slider's colours: the library's with [bar] as the selected bar while the
 * screen is on. While dimmed, as an outlined button: a transparent container
 * ([outlinedWhileDimmed] draws the outline), the buttons' glyphs in the dimmed
 * content colour, the selected bar toned down, the rest of the bar dark grey
 * (black on a low-bit display).
 */
@Composable
private fun sliderColorsFor(bar: Color): SliderColors {
  val dimmed = LocalDimmed.current ?: return SliderDefaults.sliderColors(selectedBarColor = bar)
  val content = dimmedContent(null, dimmed)
  return SliderDefaults.sliderColors(
    containerColor = Color.Transparent,
    buttonIconColor = content,
    selectedBarColor = dimmedTone(bar, dimmed),
    // Dark grey, so the bar's whole range stays readable; black on a low-bit display.
    unselectedBarColor = if (dimmed.lowBit) Color.Black else Color(0xFF2E2E33),
    selectedBarSeparatorColor = Color.Black,
    unselectedBarSeparatorColor = Color.Black,
    disabledContainerColor = Color.Transparent,
  )
}

/**
 * The outline of a control that takes no border of its own (the slider) while
 * the screen is dimmed: the border of an outlined button, in [shape].
 */
@Composable
private fun Modifier.outlinedWhileDimmed(shape: Shape): Modifier {
  val border = buttonBorderFor(null) ?: return this
  return this.border(border, shape)
}

/** A round button's colours: as given while the screen is on, an outline on black while it is dimmed. */
@Composable
private fun iconButtonColorsFor(normal: IconButtonColors, outline: Color?): IconButtonColors {
  val dimmed = LocalDimmed.current ?: return normal
  return IconButtonDefaults.outlinedIconButtonColors(contentColor = dimmedContent(outline, dimmed))
}

/**
 * A switch button's colours: the library's while the screen is on; while
 * dimmed a black button whose switch is an outline, in the accent when on.
 */
@Composable
private fun switchColorsFor(): SwitchButtonColors {
  val dimmed = LocalDimmed.current ?: return SwitchButtonDefaults.switchButtonColors()
  val content = dimmedContent(null, dimmed)
  val on = MaterialTheme.colorScheme.primary
  return SwitchButtonDefaults.switchButtonColors(
    checkedContainerColor = Color.Black,
    checkedContentColor = content,
    checkedThumbColor = on,
    checkedThumbIconColor = Color.Black,
    checkedTrackColor = Color.Black,
    checkedTrackBorderColor = on,
    uncheckedContainerColor = Color.Black,
    uncheckedContentColor = content,
    uncheckedThumbColor = dimmedOutline(dimmed),
    uncheckedTrackColor = Color.Black,
    uncheckedTrackBorderColor = dimmedOutline(dimmed),
  )
}

/**
 * The `hide` hint while dimmed: the node keeps its space and draws nothing
 * there, also for TalkBack.
 */
private fun Modifier.hiddenWhileDimmed(hint: String?, dimmed: WearDimmed?): Modifier =
  if (hint == DIMMED_HIDE && dimmed != null) this.alpha(0f).clearAndSetSemantics {} else this

/**
 * The clock of the time at the top of the screen: the system's when null. The
 * screenshot tests (RenderTreeScreenshotTest) set a fixed one, so an image
 * does not depend on the time it is drawn at.
 */
internal val LocalWearTimeSource = staticCompositionLocalOf<TimeSource?> { null }

/** Parse a "#RRGGBB" theme override, or null when absent/invalid. */
private fun themeColor(theme: Map<String, String>, name: String): Color? =
  theme[name]?.let { hex ->
    try { Color(android.graphics.Color.parseColor(hex)) } catch (e: Exception) { null }
  }

/** Size of the three icon steps, matching the point sizes of the watchOS shell. */
private fun iconSize(size: String?): Dp = when (size) {
  "small" -> 16.dp
  "large" -> 36.dp
  else -> 24.dp
}

/** Size of the glyph before the label of a button or a list row. */
private val InlineIconSize = 18.dp

/**
 * A glyph at a fixed size. A null tint keeps the content color of the parent
 * (a chip or button); decorative glyphs sit before a label that already names
 * the action, so they carry no description.
 */
@Composable
private fun GlyphIcon(
  vector: ImageVector,
  name: String,
  tint: Color?,
  size: Dp,
  decorative: Boolean = false,
) {
  val description = if (decorative) null else name.replace('-', ' ')
  if (tint == null) {
    Icon(imageVector = vector, contentDescription = description, modifier = Modifier.size(size))
  } else {
    Icon(
      imageVector = vector,
      contentDescription = description,
      tint = tint,
      modifier = Modifier.size(size),
    )
  }
}

/**
 * Decodes the images bundled in the app's assets (`app/assets/...`, copied
 * there by `wear sync`), each downsampled to the screen width, and keeps the
 * most recently drawn ones (WearLruCache); the files total at most 8 MB at
 * sync. A source that is rejected, missing or undecodable is remembered as a
 * failure, logged once in debuggable builds, and drawn as a placeholder without
 * being read again.
 */
private object BundledImages {
  private const val FAILURE_LIMIT = 64
  private val decoded = WearLruCache<String, ImageBitmap>()
  private val failed = HashSet<String>()

  @Synchronized
  fun load(assets: AssetManager, src: String, screenWidthPx: Int, debuggable: Boolean): ImageBitmap? {
    decoded[src]?.let { return it }
    if (src in failed) return null
    // The rule runs before any asset path is built from the source.
    val problem = if (!ImageSource.isValid(src)) {
      "the source is not a path under assets/"
    } else {
      try {
        val path = "app/" + src
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        assets.open(path).use { BitmapFactory.decodeStream(it, null, bounds) }
        // Halve while the decoded width stays at least the screen width: the
        // bitmap is never larger than needed (BitmapFactory.Options.inSampleSize).
        var sample = 1
        while (screenWidthPx > 0 && bounds.outWidth / (sample * 2) >= screenWidthPx) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val bitmap = assets.open(path).use { BitmapFactory.decodeStream(it, null, options) }
        if (bitmap == null) {
          "the file cannot be decoded"
        } else {
          decoded[src] = bitmap.asImageBitmap()
          return decoded[src]
        }
      } catch (e: Exception) {
        "the file is missing or cannot be read: " + e.message
      }
    }
    // A release build logs nothing about the app's files.
    WearLogPolicy.image(debuggable, src, problem)?.let { android.util.Log.e("wear", it) }
    if (failed.size < FAILURE_LIMIT) failed.add(src)
    return null
  }
}

/**
 * A picture of the app's assets. The box is the row's width and either the
 * image's own aspect ratio or, with a height, that height (`contain` shows the
 * whole picture, `cover` fills the box and crops). Without `alt` the image is
 * decorative and has no content description. Values outside the schema's ranges
 * are clamped so a malformed payload cannot size a view beyond them.
 */
@Composable
private fun BundledImage(node: BodyNode.Image, inRow: Boolean = false) {
  val context = LocalContext.current
  val widthPx = context.resources.displayMetrics.widthPixels
  val debuggable =
    (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  val bitmap = remember(node.src, widthPx) {
    BundledImages.load(context.assets, node.src, widthPx, debuggable)
  }
  if (bitmap == null) {
    // Same treatment as a node this shell cannot draw, with the file name.
    Text(
      text = "unsupported: image " + node.src.substringAfterLast('/'),
      style = MaterialTheme.typography.bodyExtraSmall,
    )
    return
  }
  val height = node.height
  val sized = if (height == null) {
    Modifier.fillMaxWidth()
  } else if (inRow && bitmap.height > 0) {
    // In a row the box is as wide as the picture at its height, which is the
    // width the row lays it out by; a row holds an image only with a height.
    val boxHeight = height.coerceIn(16, 200)
    Modifier.size((boxHeight * bitmap.width.toFloat() / bitmap.height).dp, boxHeight.dp)
  } else {
    Modifier.fillMaxWidth().height(height.coerceIn(16, 200).dp)
  }
  Image(
    bitmap = bitmap,
    contentDescription = node.alt,
    // Dimmed with the screen, so it is no large bright area.
    modifier = sized.clip(RoundedCornerShape((node.radius ?: 0).coerceIn(0, 32).dp))
      .alpha(if (LocalDimmed.current == null) 1f else 0.5f),
    contentScale = when {
      height == null -> ContentScale.FillWidth
      node.fit == "cover" -> ContentScale.Crop
      else -> ContentScale.Fit
    },
  )
}

/**
 * Renders the @wearjs/ui render tree with Wear OS idioms, in Wear Material 3
 * (androidx.wear.compose:compose-material3): one AppScaffold for the
 * activity, as the migration guide asks
 * (developer.android.com/training/wearables/compose/migrate-to-material3),
 * and a ScreenScaffold per screen ([DimmableScreen]). The scaffold's own time
 * is left empty and the renderer draws the time itself ([ScreenTime]): the
 * scaffold shows the time again once a scrolled list is idle, over the
 * content that has moved under it, and its time has no dimmed form.
 */
@Composable
fun RenderTreeScreen(model: RenderModel) {
  MaterialTheme(colorScheme = wearColors, typography = contentDirection) {
    AppScaffold(timeText = {}) { RenderTreeContent(model) }
  }
}

/** The screen of [RenderTreeScreen] inside the theme and the app scaffold. */
@Composable
private fun RenderTreeContent(model: RenderModel) {
  // The one launcher of the system's remote input, for every input node of
  // the screen; a result is taken by the node noted at the launch. The node
  // is kept in saved state too: the activity result APIs deliver a result to
  // the launcher of a recreated activity, after the system ended the process
  // while the input was open, or after a configuration change the activity
  // does not declare in the manifest
  // (developer.android.com/training/basics/intents/result), and that
  // activity has a new model and a new script. The node is kept by its level
  // and identity path, never by a position that a later render can shift.
  val pendingInput = rememberSaveable(stateSaver = OpenInputSaver) { mutableStateOf<OpenSurface?>(null) }
  val inputLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
    val saved = pendingInput.value
    pendingInput.value = null
    model.finishInput(if (it.resultCode == Activity.RESULT_OK) TextEntry.resultText(it.data) else null, saved)
  }
  val openInput = remember(model, inputLauncher) {
    { path: List<String>, node: BodyNode.Input ->
      pendingInput.value = model.beginInput(path)
      try {
        inputLauncher.launch(TextEntry.intent(node))
      } catch (e: ActivityNotFoundException) {
        // A watch without the system's remote input: as a cancelled input.
        pendingInput.value = null
        model.finishInput(null)
      }
    }
  }
  CompositionLocalProvider(LocalOpenInput provides openInput) { RenderTreeBody(model) }
}

/** The screen of [RenderTreeContent], with the launcher of the system's remote input provided. */
@Composable
private fun RenderTreeBody(model: RenderModel) {
  val context = LocalContext.current
  val debuggable =
    (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  // Checked before anything is drawn: a script of another bridge version
  // stops before its first render, and a render of another schema version
  // (older or newer) is recorded instead of being drawn.
  if (model.incompatibleProtocol.value != null) {
    MismatchScreen(RenderModel.mismatchText(debuggable, model.incompatibleLine))
    return
  }
  val payload = model.payload.value
  if (payload == null) {
    // Until the script's first render, as the watchOS shell does.
    Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
      CircularProgressIndicator()
      ScreenTime(TIME_TAG)
    }
    return
  }
  val depth = payload.level
  // A surface over this level's screen, opened by a node of the screen.
  val open = model.surface.value?.takeIf { it.depth == depth }

  // The JS stack owns navigation; the platform back gestures pop it. An open
  // surface composes a handler of its own after this one, which takes the
  // back press while the surface is open.
  BackHandler(enabled = depth > 0) { model.send("__back") }
  // One list per depth ([levelList]).
  val lists = remember { mutableMapOf<Int, LevelList>() }
  lists.keys.removeAll { it > depth }
  val background = model.levels.value.getOrNull(depth - 1) ?: payload
  // Taken here rather than with the screen's list: the time follows it.
  val list = levelList(lists, model, depth, payload)
  // Every screen shows the current time at the top, drawn over the top edge,
  // where the list keeps its padding (TimeText: "the current time and a label
  // at the top of the screen"), curved on a round screen and straight on a
  // square one ([ScreenTime]). While the screen is on, the time scrolls away
  // as the list scrolls, as the guidance asks for a screen with a list
  // (developer.android.com/training/wearables/compose/time-text). While dimmed
  // the screen keeps every node in its place and the time stays, as the
  // always-on guidance asks (developer.android.com/training/wearables/views/always-on).
  // An open surface (a picker) fills the screen with its own label at the top
  // and shows no time while the screen is on: Material 3 for Wear OS hides the
  // status bar over its full-screen pickers in the same way
  // (developer.android.com/training/wearables/status-bar).
  val dimmed = model.dimmed.value
  // The frame the dimmed state changes in reads the state of the frame
  // before, so it draws at once whichever way the state changes; the frame
  // after it reads the new state.
  val wasDimmed = remember { mutableStateOf(dimmed != null) }
  val motion = WearAnimationGate.allows(
    payloadMoves = model.moves.value,
    dimmed = dimmed != null,
    wasDimmed = wasDimmed.value,
    reduceMotion = reducesMotion(),
  )
  SideEffect { if (wasDimmed.value != (dimmed != null)) wasDimmed.value = dimmed != null }
  CompositionLocalProvider(LocalDimmed provides dimmed, LocalMotion provides motion) {
    Box(Modifier.fillMaxSize()) {
      DimmableScreen(model, payload, depth, open, background, lists)
      if (dimmed != null) {
        ScreenTime(DIMMED_TIME_TAG)
      } else if (open == null) {
        ScreenTime(TIME_TAG, Modifier.scrollAwayWith(list))
      }
    }
  }
}

/** The test tag of the time while the screen is on. */
internal const val TIME_TAG = "wear-time"

/** The test tag of the time while the screen is dimmed. */
internal const val DIMMED_TIME_TAG = "wear-dimmed-time"

/**
 * The current time at the top of the screen, from [LocalWearTimeSource]:
 * curved on a round screen and straight on a square one, as the time text
 * guidance draws it ("When the device has a round screen time text is
 * curved. When the device has a rectangular screen, time text is straight.",
 * developer.android.com/training/wearables/compose/time-text). The TimeText
 * of Wear Material 3 is "drawn in a curve, following the top edge of the
 * screen" on every screen
 * (developer.android.com/reference/kotlin/androidx/wear/compose/material3/package-summary),
 * so a square screen draws [StraightTime].
 */
@Composable
private fun ScreenTime(tag: String, modifier: Modifier = Modifier) {
  val time = modifier.testTag(tag)
  val source = LocalWearTimeSource.current ?: TimeTextDefaults.rememberTimeSource(TimeTextDefaults.timeFormat())
  if (LocalConfiguration.current.isScreenRound) {
    TimeText(modifier = time, timeSource = source)
  } else {
    StraightTime(source.currentTime(), time)
  }
}

/**
 * The time on one straight line, centred at the top of the screen, in the
 * style, colour, background and top padding of the curved TimeText
 * ([TimeTextDefaults]).
 */
@Composable
private fun StraightTime(time: String, modifier: Modifier) {
  val style = TimeTextDefaults.timeTextStyle()
  Box(
    modifier.fillMaxWidth().padding(TimeTextDefaults.ContentPadding),
    contentAlignment = Alignment.TopCenter,
  ) {
    Text(
      time,
      modifier = Modifier.background(TimeTextDefaults.backgroundColor(), CircleShape).padding(horizontal = 6.dp),
      color = style.color,
      fontSize = style.fontSize,
      fontFamily = style.fontFamily,
      fontWeight = style.fontWeight,
      letterSpacing = style.letterSpacing,
      maxLines = 1,
    )
  }
}

/**
 * Scrolls the time away as the list's content reaches under it: up and out
 * of view, fading, as the first item goes above the list's top padding, and
 * gone while the first item is off the screen. The scroll-away of Wear
 * Material 3 follows one item from a fixed offset and brings the time back
 * once the list is idle; this follows the top edge of the first item as
 * [StartClear] measures it, where every screen starts whether that item is
 * short or tall, so the time is whole at the start and never covers content.
 * Read while drawing: scrolling does not compose the screen again.
 */
private fun Modifier.scrollAwayWith(list: LevelList): Modifier = graphicsLayer {
  val items = list.state.layoutInfo.visibleItemsInfo
  val listTop = list.start.listTop()
  val firstTop = list.start.firstTop()
  val band = ListTopPadding.toPx()
  val under = when {
    // Before the list is placed, and in an empty list, nothing is under it.
    items.isEmpty() || listTop == null -> 0f
    // A list scrolled past its first item, also one restored there, which
    // has never placed that item.
    items.none { it.index == 0 } -> band
    firstTop == null -> 0f
    else -> listTop + band - firstTop
  }
  val progress = (under / band).coerceIn(0f, 1f)
  translationY = -band * progress
  alpha = 1f - progress
}

/**
 * The same for a column scrolled by [scroll]: up and out of view, fading, as
 * the column scrolls by the list's top padding. Wear Material 3 has a
 * scroll-away only for its scaffold, which shows the time again once the
 * column is idle.
 */
private fun Modifier.scrollAwayWith(scroll: ScrollState): Modifier = graphicsLayer {
  val band = ListTopPadding.toPx()
  val progress = (scroll.value / band).coerceIn(0f, 1f)
  translationY = -band * progress
  alpha = 1f - progress
}

/** The list of one level: its state, and where it starts ([StartClear]). */
private class LevelList(val state: ScalingLazyListState, val start: StartClear)

/**
 * The list of [level]: one per depth, so a covered screen keeps its scroll
 * position and a newly pushed one starts at the top. A level of a restored
 * launch starts at its saved position: the state is created with it, so the
 * first frame already shows it (ScalingLazyListState takes the initial centre
 * item and its offset); one without a saved position is settled by
 * [StartClear] first.
 */
private fun levelList(
  lists: MutableMap<Int, LevelList>,
  model: RenderModel,
  level: Int,
  screen: RenderPayload,
): LevelList = lists.getOrPut(level) {
  val saved = model.scroll.take(level, listItemCount(screen))
  if (saved == null) {
    LevelList(ScalingLazyListState(), StartClear(fresh = true))
  } else {
    LevelList(ScalingLazyListState(saved.index, saved.offset), StartClear(fresh = false))
  }
}

/** The screen of [RenderTreeScreen] with its surface and its back swipe. */
@Composable
private fun DimmableScreen(
  model: RenderModel,
  payload: RenderPayload,
  depth: Int,
  open: OpenSurface?,
  background: RenderPayload,
  lists: MutableMap<Int, LevelList>,
) {
  // With a surface open the surface is the content and this level's screen
  // the background, under the key it has as content, so the swipe closes the
  // surface and shows the same level. The keys tell the box which slot holds
  // which, so remembered state moves with the screen
  // (developer.android.com/reference/kotlin/androidx/wear/compose/material3/SwipeToDismissBox.composable).
  // Without a level below and a surface there is nothing to swipe to: the
  // swipe is off, and the box composes a background only while it is swiped.
  SwipeToDismissBox(
    onDismissed = { if (open != null) model.closeSurface() else model.send("__back") },
    backgroundKey = if (open != null) depth else depth - 1,
    contentKey = if (open != null) SurfaceKey(open.path) else depth,
    userSwipeEnabled = open != null || depth > 0,
  ) { isBackground ->
    if (open != null && !isBackground) {
      RenderSurface(open, payload, model)
    } else {
      val level = if (isBackground && open == null) depth - 1 else depth
      val screen = if (level == depth) payload else background
      val list = levelList(lists, model, level, screen)
      val listState = list.state
      // Recorded outside composition: reading the state in a flow does not
      // recompose the screen as the list scrolls.
      LaunchedEffect(listState, level) {
        snapshotFlow { ScrollPosition(listState.centerItemIndex, listState.centerItemScrollOffset) }
          .collect { model.scroll.record(level, it) }
      }
      // The screen scaffold of the level, with the list's scroll indicator
      // ([ScreenScrollIndicator]), which it places at the end of the screen's
      // middle and shows while the list scrolls; none while dimmed. Its time
      // is the app scaffold's, which is empty ([RenderTreeScreen]).
      ScreenScaffold(
        scrollState = listState,
        scrollIndicator = if (LocalDimmed.current == null) {
          { ScreenScrollIndicator(listState) }
        } else {
          null
        },
      ) {
        // The screen under an open surface is not the one tests address, and
        // neither it nor a dimmed screen answers the one-handed gesture.
        val onTop = !isBackground && open == null
        CompositionLocalProvider(LocalOneHandedGestureEnabled provides (onTop && LocalDimmed.current == null)) {
          RenderScreenList(screen, model, list, tagged = onTop)
        }
      }
    }
  }
}

/** The key of an open surface in the swipe box, apart from the depths that key the screens. */
private data class SurfaceKey(val path: List<String>)

/**
 * The scroll indicator of a screen's list: curved along the edge on a round
 * screen and straight on a square one. ScrollIndicator of Wear Material 3
 * "detects if the screen is round or square and draws itself as a curve or
 * line" by its reference
 * (developer.android.com/reference/kotlin/androidx/wear/compose/material3/ScrollIndicator.composable),
 * but 1.7.2 draws an arc on every screen, from the screen's width alone, so a
 * square screen draws [StraightScrollIndicator].
 */
@Composable
private fun ScreenScrollIndicator(state: ScalingLazyListState) {
  if (LocalConfiguration.current.isScreenRound) {
    ScrollIndicator(state)
  } else {
    StraightScrollIndicator(state)
  }
}

/** The test tag of the straight scroll indicator. */
internal const val STRAIGHT_SCROLL_TAG = "wear-straight-scroll"

/**
 * The length of the scroll indicator's track: "always 50 dp high (doesn't
 * scale proportionally)" on every screen size
 * (developer.android.com/design/ui/wear/guides/m2-5/components/position-indicator).
 */
private val ScrollTrackLength = 50.dp

/** The space between the thumb and the track, this shell's value (the 3 dp of the curved indicator). */
private val ScrollThumbGap = 3.dp

/**
 * The space between the scroll indicator and the screen's edge, this shell's
 * value: the 2 dp the position indicator guidance allows "to match SysUI",
 * which the curved indicator keeps as well.
 */
private val ScrollEdgePadding = 2.dp

/** The width of the scroll indicator: this shell's values, the curved indicator's 5 dp, and 6 dp from 225 dp. */
@Composable
private fun scrollIndicatorWidth(): Dp =
  if (LocalConfiguration.current.screenWidthDp >= LARGE_SCREEN_DP) 6.dp else 5.dp

/** Where a Wear OS screen counts as large (developer.android.com/training/wearables/compose/screen-size). */
private const val LARGE_SCREEN_DP = 225

/**
 * The scroll indicator as a straight bar at the end of the screen, the form
 * the earlier Wear Material PositionIndicator draws on a square screen:
 * a track of [ScrollTrackLength] and the thumb on it, [ScrollThumbGap] apart,
 * in the colours of [ScrollIndicatorDefaults], [ScrollEdgePadding] from the
 * edge, on the right in a left-to-right layout and on the left in a
 * right-to-left one, the thumb at the top at the start of the list in both.
 * The thumb's place and size are the ones the curved indicator takes from the
 * list ([scrollThumbPosition], [scrollThumbSize], the size taken again when
 * the number of items changes), and move with its animation; the first values
 * are shown without one.
 */
@Composable
private fun StraightScrollIndicator(state: ScalingLazyListState) {
  val colors = ScrollIndicatorDefaults.colors()
  val width = scrollIndicatorWidth()
  val edge = ScrollEdgePadding
  val onTheRight = LocalLayoutDirection.current == LayoutDirection.Ltr
  val thumbAt = remember(state) { Animatable(0f) }
  val thumbSize = remember(state) { Animatable(0f) }
  LaunchedEffect(state) {
    var first = true
    var items = -1
    var thumb = 0f
    snapshotFlow { scrollWindowOf(state) }.filterNotNull().collect { window ->
      if (window.totalItems != items) {
        items = window.totalItems
        thumb = scrollThumbSize(window).toFloat()
      }
      val at = scrollThumbPosition(window).toFloat()
      if (first) {
        thumbSize.snapTo(thumb)
        thumbAt.snapTo(at)
        first = false
      } else {
        launch { thumbSize.animateTo(thumb, ScrollIndicatorDefaults.PositionAnimationSpec) }
        launch { thumbAt.animateTo(at, ScrollIndicatorDefaults.PositionAnimationSpec) }
      }
    }
  }
  Box(
    Modifier.size(edge + width, ScrollTrackLength + width).testTag(STRAIGHT_SCROLL_TAG).drawBehind {
      val stroke = width.toPx()
      val gap = stroke + ScrollThumbGap.toPx()
      // The parts give up half the gap at each end, and their round ends reach
      // half the width beyond it: the bar fills the box's height.
      val length = ScrollTrackLength.toPx() + gap
      val top = (size.height - length) / 2
      val x = if (onTheRight) size.width - edge.toPx() - stroke / 2 else edge.toPx() + stroke / 2
      for (part in straightBar(length.toDouble(), gap.toDouble(), thumbAt.value.toDouble(), thumbSize.value.toDouble())) {
        val colour = if (part.thumb) colors.indicatorColor else colors.trackColor
        if (part.strength >= 1.0) {
          drawLine(
            colour,
            Offset(x, top + part.from.toFloat()),
            Offset(x, top + part.to.toFloat()),
            strokeWidth = stroke,
            cap = StrokeCap.Round,
          )
        } else if (part.strength > 0.0) {
          drawCircle(
            colour.copy(alpha = colour.alpha * part.strength.toFloat()),
            radius = stroke / 2 * part.strength.toFloat(),
            center = Offset(x, top + part.from.toFloat()),
          )
        }
      }
    },
  )
}

/** The visible part of a list as [ScrollWindow] reads it; null before the list has placed an item. */
private fun scrollWindowOf(state: ScalingLazyListState): ScrollWindow? {
  val info = state.layoutInfo
  val first = info.visibleItemsInfo.firstOrNull() ?: return null
  val last = info.visibleItemsInfo.last()
  // An item's offset is its centre or its top, as the list anchors its items.
  val centred = info.anchorType == ScalingLazyListAnchorType.ItemCenter
  val top = { item: ScalingLazyListItemInfo -> item.offset - if (centred) item.size / 2.0 else 0.0 }
  return ScrollWindow(
    totalItems = info.totalItemsCount,
    viewportHeight = info.viewportSize.height.toDouble(),
    firstIndex = first.index,
    firstTop = top(first),
    firstSize = first.size.toDouble(),
    lastIndex = last.index,
    lastTop = top(last),
    lastSize = last.size.toDouble(),
    beforePadding = (info.beforeContentPadding + info.beforeAutoCenteringPadding).toDouble(),
    afterPadding = (info.afterContentPadding + info.afterAutoCenteringPadding).toDouble(),
  )
}

/**
 * The one-handed gesture of a button marked as the screen's primary action:
 * its configuration, which the gesture and the hint share, and the hint's
 * state. Null for any other button.
 */
private class PrimaryGesture(
  val configuration: OneHandedGestureConfiguration,
  val hint: OneHandedGestureClickIndicatorState,
)

@Composable
private fun rememberPrimaryGesture(node: BodyNode.Button): PrimaryGesture? {
  if (!node.primaryAction) return null
  val configuration = rememberOneHandedGestureConfiguration(
    action = OneHandedGestureAction.Primary,
    priority = OneHandedGesturePriority.Clickable,
  )
  val hint = remember { OneHandedGestureClickIndicatorState() }
  return remember(configuration, hint) { PrimaryGesture(configuration, hint) }
}

/**
 * The content of a primary-action button, which the gesture's hint replaces
 * for a moment with an animation of the gesture: the in-context hint that
 * shows which control the gesture acts on. The library draws the hint, and the
 * system decides how often it may appear, from the user's settings
 * (developer.android.com/training/wearables/compose/one-handed-gestures,
 * developer.android.com/design/ui/wear/guides/patterns/gestures).
 */
@Composable
private fun GestureHint(
  gesture: PrimaryGesture?,
  modifier: Modifier = Modifier,
  content: @Composable () -> Unit,
) {
  if (gesture == null) {
    content()
  } else {
    OneHandedGestureClickIndicator(gesture.configuration, gesture.hint, modifier) { content() }
  }
}

/**
 * Runs [onPress] on the system's one-handed gesture for the main action of a
 * screen (a double pinch on a Pixel Watch), for the button marked as the
 * screen's primary action. The library registers it on Wear OS 7 and later
 * and does nothing on a watch without the gesture; [source] is the button's
 * own, so the gesture draws a press
 * (developer.android.com/training/wearables/compose/one-handed-gestures).
 * When the system reports the gesture available, the button shows its hint
 * ([GestureHint]).
 *
 * Registered only while the middle of the button is on the screen: the list
 * composes rows beyond its edges, and the modifier "does not track whether
 * the composable is visible or clipped"
 * (developer.android.com/reference/kotlin/androidx/wear/compose/material3/onehandedgesture/oneHandedGesture.modifier).
 * Until then the list has the gesture ([scrolledByGesture]).
 */
@Composable
private fun Modifier.pressedByGesture(
  node: BodyNode.Button,
  gesture: PrimaryGesture?,
  source: MutableInteractionSource?,
  onPress: () -> Unit,
): Modifier {
  if (gesture == null) return this
  val scope = rememberCoroutineScope()
  val onScreen = remember { mutableStateOf(false) }
  val placed = onGloballyPositioned {
    val middle = it.localToRoot(Offset(it.size.width / 2f, it.size.height / 2f)).y
    onScreen.value = middle > 0f && middle < it.findRootCoordinates().size.height
  }
  if (!onScreen.value) return placed
  return placed.oneHandedGesture(
    gestureConfiguration = gesture.configuration,
    onGestureLabel = node.label,
    interactionSource = source,
    onGestureAvailable = { scope.launch { gesture.hint.showIndicator() } },
    onGesture = { onPress() },
  )
}

/**
 * Scrolls the list on the same gesture while no primary action is on the
 * screen, and from its end back to its start: a button out of view comes into
 * view first, and the next gesture presses it. A list whose rows fit on the
 * screen leaves the gesture alone; canScrollForward does not tell, since the
 * list can centre each of its rows.
 */
@Composable
private fun Modifier.scrolledByGesture(state: ScalingLazyListState): Modifier {
  val padding = with(LocalDensity.current) { ListTopPadding.toPx() }
  val overflows by remember(state, padding) {
    derivedStateOf { scrollWindowOf(state)?.let { !it.fits(padding.toDouble()) } ?: false }
  }
  if (!overflows) return this
  val gesture = rememberOneHandedGestureConfiguration(
    action = OneHandedGestureAction.Primary,
    priority = OneHandedGesturePriority.Scrollable,
  )
  return oneHandedGesture(
    gestureConfiguration = gesture,
    onGestureLabel = null,
    onGesture = { OneHandedGestureDefaults.scrollDown(state) },
  )
}

/**
 * The identities from the screen's body down to the node being composed
 * ([OpenSurface.path]); a node that opens a surface passes it to the model.
 */
private val LocalNodePath = staticCompositionLocalOf { emptyList<String>() }

/**
 * The surface open over the screen, with a back handler composed after the
 * screen's, so the back press closes the surface (BackHandler: "the one that
 * is composed last among all enabled handlers will be invoked",
 * developer.android.com/reference/kotlin/androidx/activity/compose/BackHandler.composable).
 * It is drawn for the node at its path in the latest payload of the level; a
 * node without a surface of its own closes it.
 */
@Composable
private fun RenderSurface(open: OpenSurface, payload: RenderPayload, model: RenderModel) {
  BackHandler { model.closeSurface() }
  val node = RenderModel.nodeAt(payload.body, open.path)
  MaterialTheme(colorScheme = themedColors(payload.theme), typography = contentDirection) {
    if (node is BodyNode.Picker && RenderModel.opensSurface(node)) {
      PickerSurface(node, open, payload.renderId, model)
    } else if (node is BodyNode.PickerGroup && RenderModel.opensSurface(node)) {
      PickerGroupSurface(node, open, payload.renderId, model)
    } else {
      LaunchedEffect(open) { model.closeSurface() }
    }
  }
}

/** Keeps the open input in saved state as [OpenSurface.toSaved] makes it; nothing while none is open. */
private val OpenInputSaver = Saver<OpenSurface?, ArrayList<String>>(
  save = { it?.toSaved() },
  restore = { OpenSurface.fromSaved(it) },
)

/**
 * Opens the system's remote input for the input node at a path of the screen
 * on top; [RenderTreeContent] provides it, with the screen's one launcher.
 */
private val LocalOpenInput = staticCompositionLocalOf<(List<String>, BodyNode.Input) -> Unit> { { _, _ -> } }

/**
 * The system's remote input for an input node: the intent of
 * RemoteInputIntentHelper (androidx.wear:wear-input,
 * developer.android.com/reference/androidx/wear/input/RemoteInputIntentHelper)
 * with one RemoteInput that allows free-form text, so the user speaks, types
 * or draws emoji, and whose action is done
 * (developer.android.com/reference/androidx/wear/input/WearableRemoteInputExtender).
 * The label is the title of the input and the placeholder its hint, each
 * standing in for the other when one is absent. "RemoteInput and Wear OS apps
 * expect only single-line text entry"
 * (developer.android.com/training/wearables/user-input/wear-ime).
 */
internal object TextEntry {
  /** The key of the entered text in the input's results. */
  const val RESULT_KEY = "wear-input"

  fun intent(node: BodyNode.Input): Intent {
    val title = node.label ?: node.placeholder
    val hint = node.placeholder ?: node.label
    val remoteInput = RemoteInput.Builder(RESULT_KEY)
      .apply { if (hint != null) setLabel(hint) }
      .wearableExtender {
        setEmojisAllowed(true)
        setInputActionType(EditorInfo.IME_ACTION_DONE)
      }
      .build()
    val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
    RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(remoteInput))
    if (title != null) RemoteInputIntentHelper.putTitleExtra(intent, title)
    return intent
  }

  /** The confirmed text of a result, or null when the result holds none. */
  fun resultText(data: Intent?): String? =
    data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence(RESULT_KEY)?.toString()
}

/**
 * The field of an input node: a full-width filled tonal Button with the label
 * and, as its secondary label, the value in the content colour, or the
 * placeholder in the secondary colour while the value is empty (without a
 * label, the value or the placeholder is the Button's label). A tap opens the system's remote input
 * ([TextEntry]); its confirmed text is sent once, as [inputText] makes it, and
 * a cancel sends nothing ([RenderModel.finishInput]). While dimmed it is an
 * outline on black, as a button is, with the value in the dimmed content
 * colour and the placeholder in the dimmed secondary colour, the one of a
 * muted text ([glanceColor]); a low-bit display draws both in white.
 */
@Composable
private fun InputField(node: BodyNode.Input) {
  val path = LocalNodePath.current
  val open = LocalOpenInput.current
  val empty = node.value.isEmpty()
  val shown = if (empty) node.placeholder ?: "" else node.value
  val colors = buttonColorsFor(ButtonDefaults.filledTonalButtonColors(), null)
  // A dimmed button draws its secondary label in its content colour; the
  // placeholder keeps the secondary colour of the dimmed theme instead.
  val placeholderColor =
    if (LocalDimmed.current == null) colors.secondaryContentColor else MaterialTheme.colorScheme.onSurfaceVariant
  // The value in the content colour and the placeholder in the secondary one,
  // in either slot, so a filled field never reads as an empty one.
  val shownText = @Composable { lines: Int ->
    Text(
      shown,
      maxLines = lines,
      overflow = TextOverflow.Ellipsis,
      color = if (empty) placeholderColor else colors.contentColor,
    )
  }
  Button(
    onClick = { open(path, node) },
    colors = colors,
    border = buttonBorderFor(null),
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp)
      .testTag("wear-input:" + (node.label ?: node.placeholder ?: "")),
    label = {
      if (node.label != null) {
        Text(node.label, maxLines = 1, overflow = TextOverflow.Ellipsis)
      } else {
        shownText(2)
      }
    },
    secondaryLabel = if (node.label != null) {
      { shownText(2) }
    } else {
      null
    },
  )
}

/**
 * The field of a picker in the screen: a full-width filled tonal Button with
 * the label and, as its secondary label, the value the payload holds. A tap
 * opens the picker's surface. A picker without values cannot be opened.
 * While dimmed it is an outline on black, as a button is.
 */
@Composable
private fun PickerField(node: BodyNode.Picker, model: RenderModel) {
  val column = PickerColumn.of(node)
  val path = LocalNodePath.current
  val shown = if (column.count == 0) "" else column.text(column.indexOf(node.value) ?: 0)
  Button(
    onClick = { model.openSurface(path) },
    enabled = column.count > 0,
    colors = buttonColorsFor(ButtonDefaults.filledTonalButtonColors(), null),
    border = buttonBorderFor(null),
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).testTag("wear-picker:" + node.label),
    label = { Text(node.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
    secondaryLabel = { Text(shown, maxLines = 1, overflow = TextOverflow.Ellipsis) },
  )
}

/**
 * The state of a picker on an open surface, made once per opening and picker
 * and not saved, so a payload that arrives while the surface is open leaves
 * the picker where the user has it; when the values change, it keeps the
 * chosen value by id or by number.
 */
@Composable
private fun rememberSurfacePickerState(open: OpenSurface, node: BodyNode.Picker, column: PickerColumn): PickerState {
  val state = remember(open, node.wrap) {
    PickerState(column.count, column.indexOf(node.value) ?: 0, node.wrap)
  }
  var shownColumn by remember(open) { mutableStateOf(column) }
  LaunchedEffect(column) {
    if (column != shownColumn) {
      val held = shownColumn.value(state.selectedOptionIndex.coerceIn(0, shownColumn.count - 1))
      if (state.numberOfOptions != column.count) state.numberOfOptions = column.count
      state.scrollToOption(column.indexOf(held) ?: 0)
      shownColumn = column
    }
  }
  return state
}

/**
 * The field of a picker group in the screen: a full-width filled tonal Button
 * with the group's label and, as its secondary label, the value each picker
 * shows, with the separator between them (a picker without values keeps its
 * place empty). A tap opens the group's surface with the first picker
 * selected. Under the Button, each child the group cannot hold is drawn as
 * unsupported, as on watchOS and in the preview. While dimmed the Button is
 * an outline on black, as a button is.
 */
@Composable
private fun PickerGroupField(node: BodyNode.PickerGroup, model: RenderModel) {
  val path = LocalNodePath.current
  val pickers = RenderModel.groupPickers(node)
  Column(modifier = Modifier.fillMaxWidth()) {
    Button(
      onClick = { model.openSurface(path) },
      enabled = pickers.isNotEmpty(),
      colors = buttonColorsFor(ButtonDefaults.filledTonalButtonColors(), null),
      border = buttonBorderFor(null),
      modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).testTag("wear-picker:" + node.label),
      label = { Text(node.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
      secondaryLabel = {
        Text(RenderModel.groupFieldText(node), maxLines = 1, overflow = TextOverflow.Ellipsis)
      },
    )
    RenderModel.groupUnsupported(node).forEach { type ->
      Text(text = "unsupported: " + type, style = MaterialTheme.typography.bodyExtraSmall)
    }
  }
}

/**
 * The surface of an open picker group: its label, the Wear Material 3
 * PickerGroup (androidx.wear.compose:compose-material3) with one item per
 * picker and the separator between them, and a confirm button (PickerGroup,
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/PickerGroup.composable).
 * The surface holds which picker is selected; it opens with the first
 * one selected and the row of pickers centred on the screen, laid out as a
 * single picker's surface is. Confirm sends one action for each picker whose
 * resting value is not the payload's, with the handlers and render of the
 * latest payload of the level, and closes the surface.
 */
@Composable
private fun PickerGroupSurface(node: BodyNode.PickerGroup, open: OpenSurface, renderId: Int, model: RenderModel) {
  val pickers = RenderModel.groupPickers(node)
  val columns = pickers.map { (_, picker) -> PickerColumn.of(picker) }
  val states = pickers.mapIndexed { index, (identity, picker) ->
    key(identity) { rememberSurfacePickerState(open, picker, columns[index]) }
  }
  var selected by remember(open) { mutableIntStateOf(0) }
  val chosen = selected.coerceIn(0, maxOf(0, states.size - 1))
  val separator = node.separator
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
    modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
  ) {
    Text(
      text = node.label,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 4.dp),
    )
    PickerGroup(
      selectedPickerState = states.getOrNull(chosen),
      // The whole row centred, not the selected picker: the shell's choice for
      // a group of at most three short pickers.
      autoCenter = false,
      modifier = Modifier
        .fillMaxWidth()
        .height(SurfacePickerHeight)
        .clipToBounds()
        .testTag("wear-picker-surface:" + node.label),
    ) {
      pickers.forEachIndexed { index, (identity, picker) ->
        key(identity) {
          if (index > 0 && separator != null) {
            Text(
              separator,
              style = MaterialTheme.typography.displayMedium,
              color = MaterialTheme.colorScheme.onBackground,
            )
          }
          PickerGroupItem(
            pickerState = states[index],
            selected = index == chosen,
            onSelected = { selected = index },
            contentDescription = { picker.label },
            option = { optionIndex, _ ->
              Text(
                text = columns[index].text(optionIndex.coerceIn(0, columns[index].count - 1)),
                style = MaterialTheme.typography.displayMedium,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = 1,
              )
            },
          )
        }
      }
    }
    Spacer(Modifier.height(4.dp))
    IconButton(
      onClick = {
        pickers.forEachIndexed { index, (_, picker) ->
          columns[index].sends(states[index].selectedOptionIndex, picker.value)?.let {
            model.send(picker.onChange, it, renderId)
          }
        }
        model.closeSurface()
      },
      colors = IconButtonDefaults.filledIconButtonColors(),
      modifier = Modifier.size(IconButtonDefaults.SmallButtonSize).testTag("wear-picker-confirm"),
    ) {
      iconVector("check")?.let { GlyphIcon(it, "check", null, InlineIconSize, decorative = true) }
    }
  }
}

/**
 * The height of a picker on a surface. The shell sizes the label, the picker
 * and the confirm button below it, centred together, for a 192 dp round
 * screen (24 + 92 + 4 + 48 dp), and clips the picker to its height, so no
 * option is drawn behind the button.
 */
private val SurfacePickerHeight = 92.dp

/**
 * The surface of an open picker: its label, the Wear Material 3 Picker
 * (androidx.wear.compose:compose-material3) over the indices of its values,
 * and a confirm button (Picker,
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/Picker.composable).
 * The picker's state is made once per opening and is not saved, so a payload
 * that arrives while the surface is open leaves the picker where the user
 * has it; when the values change, it keeps the chosen value by id or by
 * number. `wrap` sets `shouldRepeatOptions`
 * (developer.android.com/reference/kotlin/androidx/wear/compose/material3/PickerState).
 * The shell adds no rotary handler of its own: the picker's default turns it
 * by rotary input with snapping, and the on-device test turns it so. The
 * swipe box leaves the screen under the surface out of composition. The
 * confirm button sends one action when the resting value is not the
 * payload's, with the handler and render of the latest payload of the level,
 * and closes the surface.
 */
@Composable
private fun PickerSurface(node: BodyNode.Picker, open: OpenSurface, renderId: Int, model: RenderModel) {
  val column = PickerColumn.of(node)
  val state = rememberSurfacePickerState(open, node, column)
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
    modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
  ) {
    Text(
      text = node.label,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.padding(start = 24.dp, end = 24.dp, bottom = 4.dp),
    )
    Picker(
      state = state,
      contentDescription = { node.label },
      modifier = Modifier
        .fillMaxWidth()
        .height(SurfacePickerHeight)
        .clipToBounds()
        .testTag("wear-picker-surface:" + node.label),
    ) { optionIndex ->
      Text(
        text = column.text(optionIndex.coerceIn(0, column.count - 1)),
        style = if (column.options == null) {
          MaterialTheme.typography.displayMedium
        } else {
          MaterialTheme.typography.displaySmall
        },
        color = MaterialTheme.colorScheme.onBackground,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
    Spacer(Modifier.height(4.dp))
    IconButton(
      onClick = {
        column.sends(state.selectedOptionIndex, node.value)?.let { model.send(node.onChange, it, renderId) }
        model.closeSurface()
      },
      colors = IconButtonDefaults.filledIconButtonColors(),
      modifier = Modifier.size(IconButtonDefaults.SmallButtonSize).testTag("wear-picker-confirm"),
    ) {
      iconVector("check")?.let { GlyphIcon(it, "check", null, InlineIconSize, decorative = true) }
    }
  }
}

/**
 * Each text takes its direction from its first strong character, as SwiftUI's
 * text does: on a right-to-left screen an English string keeps its order while
 * the layout mirrors, and an Arabic or Hebrew string reads right to left on a
 * left-to-right screen. Text without a strong character follows the layout.
 * Every style of the Wear Material 3 Typography but the curved ones of the
 * time, which draws no words.
 */
private val contentDirection: Typography = Typography().let { t ->
  fun TextStyle.byContent() = copy(textDirection = TextDirection.Content)
  t.copy(
    displayLarge = t.displayLarge.byContent(),
    displayMedium = t.displayMedium.byContent(),
    displaySmall = t.displaySmall.byContent(),
    titleLarge = t.titleLarge.byContent(),
    titleMedium = t.titleMedium.byContent(),
    titleSmall = t.titleSmall.byContent(),
    labelLarge = t.labelLarge.byContent(),
    labelMedium = t.labelMedium.byContent(),
    labelSmall = t.labelSmall.byContent(),
    bodyLarge = t.bodyLarge.byContent(),
    bodyMedium = t.bodyMedium.byContent(),
    bodySmall = t.bodySmall.byContent(),
    bodyExtraSmall = t.bodyExtraSmall.byContent(),
    numeralExtraLarge = t.numeralExtraLarge.byContent(),
    numeralLarge = t.numeralLarge.byContent(),
    numeralMedium = t.numeralMedium.byContent(),
    numeralSmall = t.numeralSmall.byContent(),
    numeralExtraSmall = t.numeralExtraSmall.byContent(),
  )
}

/**
 * The screen shown when the script and the shell speak different versions of
 * a protocol, in a list so that a long sentence scrolls on a round screen,
 * with the time at the top as every screen has it ([RenderTreeScreen]).
 */
@Composable
private fun MismatchScreen(text: String) {
  val scroll = rememberScrollState()
  Box(Modifier.fillMaxSize()) {
    // A screen scaffold with the column's scroll indicator; the time is the
    // renderer's, as on every screen ([RenderTreeScreen]).
    ScreenScaffold(scrollState = scroll) {
      // A column that starts at the top, not a list that centres its one item:
      // the first line of a long sentence stays in view. The padding keeps that
      // line inside a round screen, below the time; a short text sits in the middle.
      Column(
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
          .fillMaxSize()
          .verticalScroll(scroll)
          .padding(horizontal = 24.dp, vertical = 36.dp)
          .testTag("wear-mismatch"),
      ) {
        Text(
          text = text,
          textAlign = TextAlign.Center,
          color = MaterialTheme.colorScheme.onBackground,
          modifier = Modifier.fillMaxWidth(),
        )
      }
    }
    // Scrolls away with the column.
    ScreenTime(TIME_TAG, Modifier.scrollAwayWith(scroll))
  }
}

/**
 * The items a screen's list has: its title, one per entry of a list node at
 * the top of the body, and one per other run.
 */
private fun listItemCount(payload: RenderPayload): Int = screenRows(payload).size

/**
 * One screen's scrollable list. Every item is keyed by its identity
 * (screenRows), so a keyed row that moves is the same item to Compose and
 * keeps its state.
 */
@Composable
private fun RenderScreenList(
  payload: RenderPayload,
  model: RenderModel,
  list: LevelList,
  tagged: Boolean,
) {
  val listState = list.state
  val theme = payload.theme
  val renderId = payload.renderId
  val rows = remember(payload) { screenRows(payload) }
  // The side margins are shares of the screen width (LIST_SIDE_MARGIN,
  // TITLE_INTERNAL_MARGIN), so a larger screen keeps the same proportions.
  val screenWidth = LocalConfiguration.current.screenWidthDp
  val sideMargin = (screenWidth * LIST_SIDE_MARGIN).dp
  val titleMargin = (screenWidth * TITLE_INTERNAL_MARGIN).dp

  val dimmed = LocalDimmed.current
  val colors = themedColors(theme).let { if (dimmed == null) it else dimmedColors(it, dimmed) }
  val start = list.start
  val topPadding = with(LocalDensity.current) { ListTopPadding.toPx() }
  LaunchedEffect(listState) { start.settle(listState, topPadding) }
  MaterialTheme(colorScheme = colors, typography = contentDirection) {
    ScalingLazyColumn(
      state = listState,
      // The list is as wide as its widest item unless it is told otherwise,
      // and a narrow one, a ring under a short title, would sit at the side.
      modifier = (if (tagged) Modifier.testTag("wearRenderTree") else Modifier)
        .fillMaxWidth()
        .scrolledByGesture(listState)
        .onGloballyPositioned { start.placeList(it) }
        .graphicsLayer { alpha = if (start.settled.value) 1f else 0f },
      horizontalAlignment = Alignment.CenterHorizontally,
      contentPadding = PaddingValues(horizontal = sideMargin, vertical = ListTopPadding),
    ) {
      rows.forEachIndexed { index, row ->
        item(key = row.identity) {
          val first = if (index == 0) {
            Modifier.onGloballyPositioned { start.placeFirst(it) }
          } else {
            Modifier
          }
          Box(first) {
          when (row) {
            is ScreenRow.Title -> Text(
              text = row.text,
              style = MaterialTheme.typography.titleLarge,
              color = MaterialTheme.colorScheme.onBackground,
              textAlign = TextAlign.Center,
              modifier = Modifier
                .padding(start = titleMargin, end = titleMargin, bottom = 6.dp)
                .semantics { heading() },
            )
            // One lazy item per entry, as watchOS has one row per entry: the
            // list scales and scrolls each entry on its own, and rotary input
            // and the saved scroll position count entries.
            is ScreenRow.Entry -> ListEntryChip(
              row.list,
              row.entry,
              model,
              renderId,
              Modifier.hiddenWhileDimmed(row.dimmed, dimmed),
            )
            is ScreenRow.Run -> CompositionLocalProvider(
              LocalNodePath provides listOf(row.nodes.first().identity),
            ) { RenderRun(row.nodes, model, theme, renderId) }
          }
          }
        }
      }
    }
  }
}

/** The list's top and bottom padding: the time is drawn above it. */
private val ListTopPadding = 26.dp

/**
 * Where a screen without a saved position starts. The list centres its second
 * item, and when the first is tall that leaves the first above the list's top
 * padding, under the time drawn there. The list then scrolls
 * back by that much before it is first shown, dimmed or not, so the time
 * covers nothing and nothing moves when the screen dims, as the always-on
 * guidance asks ("Keep elements in the same position across Interactive and
 * Ambient modes", developer.android.com/training/wearables/views/always-on).
 * The list draws an item near its edge smaller, and the first item grows back
 * as it moves down, so one scroll can leave it a few pixels above the
 * padding: the item is measured again after each scroll, up to [PASSES] times.
 *
 * The tops are read from the coordinates when they are asked for, not kept
 * from the placement callbacks: the callbacks can arrive a frame after the
 * list has laid its items out and moved them (the list moves an item by its
 * graphics layer), and a top kept from them can be the one before the list's
 * first scroll.
 */
private class StartClear(private val fresh: Boolean) {
  /** The list and its first item, once placed; counted, so a placement is a change to wait for. */
  private var list: LayoutCoordinates? = null
  private var first: LayoutCoordinates? = null
  private val placements = mutableIntStateOf(0)

  fun placeList(coordinates: LayoutCoordinates) {
    list = coordinates
    placements.intValue++
  }

  fun placeFirst(coordinates: LayoutCoordinates) {
    first = coordinates
    placements.intValue++
  }

  /**
   * The top of the list in the window, or null before it is placed. A reader
   * in a snapshot reads again at each placement.
   */
  fun listTop(): Float? = placements.intValue.let { list }?.takeIf { it.isAttached }?.positionInWindow()?.y

  /** The top of the list's first item in the window, or null while it is not placed. */
  fun firstTop(): Float? = placements.intValue.let { first }?.takeIf { it.isAttached }?.positionInWindow()?.y

  /** False until the start is settled: the list is not drawn before. */
  val settled = mutableStateOf(!fresh)

  suspend fun settle(listState: ScalingLazyListState, topPadding: Float) {
    if (settled.value) return
    repeat(PASSES) {
      // How far the first item reaches above the padding; 0 when it is not drawn.
      val above = snapshotFlow {
        val items = listState.layoutInfo.visibleItemsInfo
        val list = listTop()
        val first = firstTop()
        when {
          items.isEmpty() || list == null -> null
          items.none { it.index == 0 } -> 0f
          first == null -> null
          else -> list + topPadding - first
        }
      }.filterNotNull().first()
      if (above <= 0f) {
        settled.value = true
        return
      }
      try {
        listState.scrollBy(-above)
      } catch (interrupted: CancellationException) {
        // The wearer's own scrolling has priority and ends this one. The list
        // stays where they move it, and it is drawn. When the screen has left
        // the composition instead, the start is settled on its return.
        currentCoroutineContext().ensureActive()
        settled.value = true
        return
      }
      // The item's new position is known once the next frame is laid out.
      withFrameNanos {}
      withFrameNanos {}
    }
    settled.value = true
  }

  private companion object {
    /** The scrolls a start takes at most; the second one moves by a few pixels. */
    const val PASSES = 3
  }
}

/** One entry of a list node: a full-width filled tonal Button with an optional detail line. */
@Composable
private fun ListEntryChip(
  node: BodyNode.ListView,
  entry: ListEntry,
  model: RenderModel,
  renderId: Int?,
  modifier: Modifier = Modifier,
) {
  Button(
    modifier = modifier.fillMaxWidth().padding(vertical = 3.dp),
    colors = buttonColorsFor(ButtonDefaults.filledTonalButtonColors(), null),
    border = buttonBorderFor(null),
    // A name this shell does not know leaves the row without a glyph.
    icon = iconVector(entry.icon)?.let { vector ->
      { GlyphIcon(vector, entry.icon ?: "", null, InlineIconSize, decorative = true) }
    },
    label = { Text(entry.label) },
    secondaryLabel = entry.detail?.let { { Text(it) } },
    onClick = { node.onSelect?.let { model.send(it, entry.id, renderId) } },
  )
}

/**
 * Where a node is drawn: at the full width of a list item or a card, or in a
 * stack, which places it across the width by its alignment and spaces it by
 * its gap.
 */
private data class NodePlace(
  /** "start", "center" or "end": where the node sits across the width, and how its lines of text align. */
  val align: String = "center",
  /** In a stack or a row the group's gap spaces the nodes, so a text adds no padding of its own. */
  val grouped: Boolean = false,
  /** Inside a row: the compact form, at the width the row gives, without fillMaxWidth. */
  val inRow: Boolean = false,
  /** In a row of three nodes: a round button takes the small size. */
  val crowded: Boolean = false,
)

/** The full width of a list item, a card or a stack; inside a row the row gives the width. */
private fun Modifier.fillWidthOutsideRow(place: NodePlace): Modifier =
  if (place.inRow) this else fillMaxWidth()

/** The place of a node at the top of a screen or in a card. */
private val FullWidth = NodePlace()

/** The spacing of a gap token, in dp; the same numbers in points on watchOS. */
private fun gapDp(gap: String?): Dp = when (gap) {
  "none" -> 0.dp
  "small" -> 4.dp
  "large" -> 12.dp
  else -> 8.dp
}

/** A stack's `align` token, with an unknown value read as the default. */
private fun alignToken(align: String?): String = when (align) {
  "start" -> "start"
  "end" -> "end"
  else -> "center"
}

/** Start and end follow the layout direction. */
private fun horizontalOf(align: String): Alignment.Horizontal = when (align) {
  "start" -> Alignment.Start
  "end" -> Alignment.End
  else -> Alignment.CenterHorizontally
}

/**
 * The side the lines of a text align to ([lineAlign]) as a TextAlign. Start
 * and end follow the layout direction, as [horizontalOf] does and as Android's
 * `textAlignment="viewStart"` does, so a short text in a stack aligned to the
 * start sits at the right of a right-to-left layout whatever the direction of
 * its own words: TextAlign.Start follows the text's direction, which
 * [contentDirection] takes from its first strong character, and "5.2 km" in
 * such a stack sat at the left. Only a paragraph whose words read the other
 * way aligns to the start of its own language.
 */
private fun textAlignOf(side: String): TextAlign = when (side) {
  "left" -> TextAlign.Left
  "right" -> TextAlign.Right
  else -> TextAlign.Center
}

/** True when a node, or a node inside it, sends actions. */
private fun sendsActions(node: BodyNode): Boolean = when (node) {
  is BodyNode.ListView, is BodyNode.Button, is BodyNode.Toggle, is BodyNode.Slider,
  is BodyNode.Stepper, is BodyNode.Chip, is BodyNode.Picker, is BodyNode.Input -> true
  is BodyNode.Card -> node.body.any { sendsActions(it.node) }
  is BodyNode.Stack -> node.body.any { sendsActions(it.node) }
  is BodyNode.Row -> node.body.any { sendsActions(it.node) }
  is BodyNode.PickerGroup -> node.body.any { sendsActions(it.node) }
  else -> false
}

@Composable
private fun RenderRun(
  run: List<IdentifiedNode>,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  place: NodePlace = FullWidth,
) {
  if (run.first().node is BodyNode.Chip) {
    ChipFlow(run, model, renderId, place)
  } else {
    DimmableNode(run.first(), model, theme, renderId, place)
  }
}

/**
 * One node with its dimmed hint: while the screen is dimmed, `placeholder`
 * draws `--` in place of the value of a text or a metric ([dimmedNode]) and
 * `hide` keeps the node's space and draws nothing there.
 */
@Composable
private fun DimmableNode(
  identified: IdentifiedNode,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  place: NodePlace,
) {
  val dimmed = LocalDimmed.current
  val node = if (dimmed == null) identified.node else dimmedNode(identified.node, identified.dimmed)
  if (identified.dimmed == DIMMED_HIDE) {
    Box(Modifier.hiddenWhileDimmed(identified.dimmed, dimmed)) {
      RenderNodeContent(node, model, theme, renderId, place, identified.node)
    }
  } else {
    RenderNodeContent(node, model, theme, renderId, place, identified.node)
  }
}

/**
 * Chips of one run, wrapped onto as many lines as the width needs. A chip is
 * Wear Material 3 CompactButton (developer.android.com/reference/kotlin/androidx/wear/compose/material3/CompactButton.composable):
 * filled colors for the selected chip, filled tonal colors for the others, and
 * the semantic selected state for assistive technology. FlowRow is
 * androidx.compose.foundation.layout.FlowRow, opted into as experimental.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChipFlow(
  chips: List<IdentifiedNode>,
  model: RenderModel,
  renderId: Int?,
  place: NodePlace = FullWidth,
) {
  FlowRow(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.spacedBy(4.dp, horizontalOf(place.align)),
  ) {
    // Each chip is composed under its identity, so a keyed chip keeps its
    // state when chips are inserted or removed before it.
    val dimmed = LocalDimmed.current
    chips.forEach { (identity, node, hint) ->
      val chip = node as? BodyNode.Chip
      if (chip != null) key(identity) {
        val outline = if (chip.selected) MaterialTheme.colorScheme.primary else null
        CompactButton(
          onClick = { model.send(chip.onTap, null, renderId, echoes = true) },
          // The hint comes last: its cleared semantics also remove the tag.
          modifier = Modifier
            .testTag("wear-chip:" + chip.label)
            .semantics { selected = chip.selected }
            .hiddenWhileDimmed(hint, dimmed),
          colors = buttonColorsFor(
            if (chip.selected) ButtonDefaults.buttonColors() else ButtonDefaults.filledTonalButtonColors(),
            outline,
          ),
          border = buttonBorderFor(outline),
          // A name this shell does not know leaves the chip without a glyph.
          icon = iconVector(chip.icon)?.let { vector ->
            { GlyphIcon(vector, chip.icon ?: "", null, InlineIconSize, decorative = true) }
          },
          label = { Text(chip.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        )
      }
    }
  }
}

/**
 * The slider row: the Wear Material 3 Slider, a bar with a decrease and an
 * increase button (developer.android.com/reference/kotlin/androidx/wear/compose/material3/Slider.composable).
 * The Int overload runs over the step index 0..highest, and the value sent is
 * the exact decimal text of the grid value at that index, never a float.
 * Rotary input: not described on the Slider page, so none is added here.
 * While dimmed it is an outline with a black container ([sliderColorsFor]):
 * the always-on guidance asks for outlines in place of solid fills
 * (developer.android.com/training/wearables/always-on), and the Slider takes
 * no border, so the outline is drawn around it.
 */
@Composable
private fun SliderRow(
  node: BodyNode.Slider,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
) {
  val grid = StepGrid.forSlider(node.min, node.max, node.step)
  val highest = grid.highest ?: 0
  val name = node.label ?: "Slider"
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
  ) {
    node.label?.let {
      Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (highest < 1) {
      // A range without a second value cannot be moved.
      Text(StepGrid.display(node.value), style = MaterialTheme.typography.bodyLarge)
    } else {
      Slider(
        value = grid.indexOf(node.value),
        onValueChange = { k -> model.send(node.onChange, grid.text(k), renderId) },
        valueProgression = 0..highest,
        decreaseIcon = { SliderDefaults.DecreaseIcon(contentDescription = "Decrease " + name) },
        increaseIcon = { SliderDefaults.IncreaseIcon(contentDescription = "Increase " + name) },
        colors = sliderColorsFor(
          if (node.color == null) MaterialTheme.colorScheme.primary else glanceColor(node.color, theme),
        ),
        modifier = Modifier
          .outlinedWhileDimmed(SliderDefaults.shape)
          .testTag("wear-slider:" + name)
          .semantics { contentDescription = name + " " + StepGrid.display(node.value) },
      )
    }
  }
}

/**
 * The stepper row, built from inline parts: a decrease round button, the
 * value and an increase round button (Wear Material 3 IconButton,
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/IconButton.composable),
 * with the slider's glyphs. The Stepper composable of Wear Compose is a
 * whole-screen control and is not used. A button is disabled at its bound;
 * rotary input is not added. While dimmed the buttons are outlines on black,
 * as a button is.
 */
@Composable
private fun StepperRow(node: BodyNode.Stepper, model: RenderModel, renderId: Int?) {
  val grid = StepGrid.forStepper(node.value, node.min, node.max, node.step)
  val k = grid.indexOf(node.value)
  val name = node.label ?: "Stepper"
  val canDecrease = grid.lowest == null || k > grid.lowest
  val canIncrease = grid.highest == null || k < grid.highest
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
  ) {
    node.label?.let {
      Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
      modifier = Modifier.fillMaxWidth(),
    ) {
      IconButton(
        onClick = { model.send(node.onChange, grid.text(k - 1), renderId) },
        enabled = canDecrease,
        colors = iconButtonColorsFor(IconButtonDefaults.filledTonalIconButtonColors(), null),
        border = buttonBorderFor(null),
        modifier = Modifier.size(IconButtonDefaults.SmallButtonSize).testTag("wear-stepper-decrease:" + name),
      ) { SliderDefaults.DecreaseIcon(contentDescription = "Decrease " + name) }
      Text(
        text = StepGrid.display(node.value) + (node.unit?.let { " " + it } ?: ""),
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.onBackground,
        modifier = Modifier.semantics { contentDescription = name + " " + StepGrid.display(node.value) + (node.unit?.let { " " + it } ?: "") },
      )
      IconButton(
        onClick = { model.send(node.onChange, grid.text(k + 1), renderId) },
        enabled = canIncrease,
        colors = iconButtonColorsFor(IconButtonDefaults.filledTonalIconButtonColors(), null),
        border = buttonBorderFor(null),
        modifier = Modifier.size(IconButtonDefaults.SmallButtonSize).testTag("wear-stepper-increase:" + name),
      ) { SliderDefaults.IncreaseIcon(contentDescription = "Increase " + name) }
    }
  }
}

/**
 * The nodes of a container's body, in order: consecutive chips as one run,
 * every other node on its own, each run composed under the identity of its
 * first node. The container lays the runs out.
 */
@Composable
private fun RenderNodes(
  nodes: List<IdentifiedNode>,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  place: NodePlace = FullWidth,
) {
  val path = LocalNodePath.current
  chipRuns(nodes).forEach { run ->
    key(run.first().identity) {
      CompositionLocalProvider(LocalNodePath provides path + run.first().identity) {
        RenderRun(run, model, theme, renderId, place)
      }
    }
  }
}

/**
 * A stack: its children top to bottom, `gap` apart, placed across the width by
 * `align` (the lines of its texts too), as one group without a surface. A
 * child the stack cannot hold is drawn as unsupported. A stack without a
 * control is read by TalkBack as one element; one with a control keeps each
 * child as its own element.
 */
@Composable
private fun StackGroup(
  node: BodyNode.Stack,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  inRow: Boolean,
) {
  val place = NodePlace(align = alignToken(node.align), grouped = true, inRow = inRow)
  val merged = if (sendsActions(node)) Modifier else Modifier.semantics(mergeDescendants = true) {}
  Column(
    horizontalAlignment = horizontalOf(place.align),
    verticalArrangement = Arrangement.spacedBy(gapDp(node.gap)),
    modifier = Modifier.fillWidthOutsideRow(place).then(merged),
  ) {
    RenderNodes(layoutChildren("stack", identified(node.body), inRow), model, theme, renderId, place)
  }
}

/** Marks the spacers among the children of a row for its layout. */
private const val ROW_SPACER = "wear:row-spacer"

/**
 * A row: its children side by side when they fit on one line, top to bottom
 * otherwise. A child the row cannot hold is drawn as unsupported, and the
 * children after the third, spacers not counted, as one unsupported
 * placeholder. The layout
 * (Layout, developer.android.com/develop/ui/compose/layouts/custom) applies
 * rowPlan to the maximum intrinsic width of each child, its width on one line,
 * which is queried before the child is measured, once
 * (developer.android.com/develop/ui/compose/layouts/intrinsic-measurements).
 * When the row fits, each child is offered its slot and centred in it, and
 * `align` places it across the row's height; otherwise the children are placed
 * top to bottom at the full width, `gap` apart, without the spacers, on the
 * side of the arrangement. One set of children serves both arrangements.
 * placeRelative mirrors the
 * positions in a right-to-left layout. The children are drawn in their
 * compact forms. A row without a control is read by TalkBack as one element;
 * one with a control keeps each child as its own element, in order.
 */
@Composable
private fun RowGroup(
  node: BodyNode.Row,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
) {
  val children = layoutChildren("row", identified(node.body))
  val place = NodePlace(
    grouped = true,
    inRow = true,
    crowded = children.count { it.node !is BodyNode.Spacer } >= Containment.ROW_MAX_NODES,
  )
  val gap = with(LocalDensity.current) { gapDp(node.gap).roundToPx() }
  val inset = with(LocalDensity.current) { RoundEndInset.roundToPx() }
  val merged = if (sendsActions(node)) Modifier else Modifier.semantics(mergeDescendants = true) {}
  val path = LocalNodePath.current
  // Where the row is drawn on a round screen, read when its children are
  // placed: a new position places them again and measures nothing.
  val round = LocalConfiguration.current.isScreenRound
  var drawn by remember { mutableStateOf<DrawnPosition?>(null) }
  val tracked = if (round) Modifier.onGloballyPositioned { drawn = DrawnPosition.of(it) } else Modifier
  Layout(
    content = {
      children.forEach { identified ->
        val identity = identified.identity
        key(identity) {
          if (identified.node is BodyNode.Spacer) {
            Box(Modifier.layoutId(ROW_SPACER))
          } else {
            CompositionLocalProvider(LocalNodePath provides path + identity) {
              Box { DimmableNode(identified, model, theme, renderId, place) }
            }
          }
        }
      }
    },
    modifier = Modifier.fillMaxWidth().then(merged).then(tracked),
  ) { measurables, constraints ->
    val spacers = measurables.map { it.layoutId == ROW_SPACER }
    val natural = measurables.mapIndexed { index, child ->
      if (spacers[index]) 0 else child.maxIntrinsicWidth(Constraints.Infinity)
    }
    val width = if (constraints.hasBoundedWidth) {
      constraints.maxWidth
    } else {
      natural.sum() + gap * maxOf(0, measurables.size - 1)
    }
    val slots = rowPlan(
      width.toDouble(),
      gap.toDouble(),
      node.arrange,
      natural.mapIndexed { index, oneLine -> RowChild(oneLine.toDouble(), spacers[index]) },
    )
    if (slots != null) {
      val placeables = measurables.mapIndexed { index, child ->
        child.measure(
          if (spacers[index]) {
            Constraints.fixed(0, 0)
          } else {
            Constraints(maxWidth = ceil(slots[index].width).toInt(), maxHeight = constraints.maxHeight)
          }
        )
      }
      val height = placeables.maxOfOrNull { it.height } ?: 0
      val shown = placeables.indices.filter { !spacers[it] }
      val pieces = shown.map { index ->
        RowSlot(slots[index].x + (slots[index].width - placeables[index].width) / 2, placeables[index].width.toDouble())
      }
      layout(width, height) {
        val room = drawn?.room(0, height, width, inset, layoutDirection)
        val fit = if (room == null) EdgeFit(pieces.map { it.x }, 1.0) else fitLine(pieces, gap.toDouble(), room)
        shown.forEachIndexed { order, index ->
          val placeable = placeables[index]
          val y = when (node.align) {
            "top" -> 0
            "bottom" -> height - placeable.height
            else -> (height - placeable.height) / 2
          }
          placeAtScale(placeable, fit.xs[order].roundToInt(), y, fit.scale)
        }
      }
    } else {
      val placeables = measurables.mapIndexed { index, child ->
        child.measure(
          if (spacers[index]) {
            Constraints.fixed(0, 0)
          } else {
            Constraints(maxWidth = width, maxHeight = constraints.maxHeight)
          }
        )
      }
      val lines = placeables.filterIndexed { index, _ -> !spacers[index] }
      val height = lines.sumOf { it.height } + gap * maxOf(0, lines.size - 1)
      layout(width, height) {
        val position = drawn
        var y = 0
        lines.forEach { placeable ->
          val x = when (node.arrange) {
            "start" -> 0
            "end" -> width - placeable.width
            else -> (width - placeable.width) / 2
          }
          // Each child is a line of its own, fitted into the room at its height.
          val room = position?.room(y, y + placeable.height, width, inset, layoutDirection)
          val piece = listOf(RowSlot(x.toDouble(), placeable.width.toDouble()))
          val fit = if (room == null) EdgeFit(listOf(x.toDouble()), 1.0) else fitLine(piece, 0.0, room)
          placeAtScale(placeable, fit.xs[0].roundToInt(), y, fit.scale)
          y += placeable.height + gap
        }
      }
    }
  }
}

/**
 * One line of content at the full width, placed by its alignment ("start",
 * "end" or "center") and, on a round screen, fitted into the room the circle
 * leaves at its height ([fitLine]) as a row's lines are: a section header or a
 * text at a side of a stack near the top or the bottom of the screen moves
 * inward, and is drawn smaller when it is wider than the room.
 */
@Composable
private fun EdgeLine(align: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
  val inset = with(LocalDensity.current) { RoundEndInset.roundToPx() }
  // Read when the line is placed, as a row does: a new position places it again.
  val round = LocalConfiguration.current.isScreenRound
  var drawn by remember { mutableStateOf<DrawnPosition?>(null) }
  val tracked = if (round) Modifier.onGloballyPositioned { drawn = DrawnPosition.of(it) } else Modifier
  Layout(content = content, modifier = modifier.fillMaxWidth().then(tracked)) { measurables, constraints ->
    val placeable = measurables.single().measure(constraints.copy(minWidth = 0))
    val width = constraints.maxWidth
    layout(width, placeable.height) {
      val x = when (align) {
        "start" -> 0
        "end" -> width - placeable.width
        else -> (width - placeable.width) / 2
      }
      val room = drawn?.room(0, placeable.height, width, inset, layoutDirection)
      val piece = listOf(RowSlot(x.toDouble(), placeable.width.toDouble()))
      val fit = if (room == null) EdgeFit(listOf(x.toDouble()), 1.0) else fitLine(piece, 0.0, room)
      placeAtScale(placeable, fit.xs[0].roundToInt(), 0, fit.scale)
    }
  }
}

/** Half the height of a small round button: where the room of a row's line is taken ([roomHeight]). */
private val RoundEndInset = 24.dp

/**
 * Where a row is drawn in the window: its left and top edges and the scale the
 * list draws it at (ScalingLazyColumn draws items near the top and the bottom
 * smaller), with the size of the screen.
 */
private data class DrawnPosition(
  val left: Float,
  val top: Float,
  val scale: Float,
  val screenWidth: Int,
  val screenHeight: Int,
) {
  /**
   * The room ([roundRoom]) for the part of the row between two heights, taken
   * at [roomHeight] with an inset of `inset` pixels, in the row's own
   * coordinates from its start edge, within its width.
   */
  fun room(from: Int, to: Int, width: Int, inset: Int, direction: LayoutDirection): EdgeRoom {
    val height = roomHeight(
      (top + from * scale).toDouble(),
      (top + to * scale).toDouble(),
      screenHeight / 2.0,
      (inset * scale).toDouble(),
    )
    val screen = roundRoom(screenWidth.toDouble(), screenHeight.toDouble(), height)
    val left = (screen.left - this.left) / scale
    val right = (screen.right - this.left) / scale
    val start = if (direction == LayoutDirection.Rtl) width - right else left
    val end = if (direction == LayoutDirection.Rtl) width - left else right
    return EdgeRoom(maxOf(0.0, start), minOf(width.toDouble(), maxOf(0.0, end)))
  }

  companion object {
    fun of(coordinates: LayoutCoordinates): DrawnPosition? {
      val width = coordinates.size.width
      if (width == 0) return null
      val origin = coordinates.localToWindow(Offset.Zero)
      val end = coordinates.localToWindow(Offset(width.toFloat(), 0f))
      val screen = coordinates.findRootCoordinates().size
      return DrawnPosition(origin.x, origin.y, (end.x - origin.x) / width, screen.width, screen.height)
    }
  }
}

/** Places a child of a row, drawn at a scale about its centre when the scale is below 1. */
private fun Placeable.PlacementScope.placeAtScale(placeable: Placeable, x: Int, y: Int, scale: Double) {
  if (scale < 1.0) {
    placeable.placeRelativeWithLayer(x, y) {
      scaleX = scale.toFloat()
      scaleY = scale.toFloat()
    }
  } else {
    placeable.placeRelative(x, y)
  }
}

/**
 * The colours of a button for a button role: filled for "primary", filled in
 * the critical colour for "destructive", filled tonal otherwise; an outline
 * while dimmed.
 */
@Composable
private fun chipColors(role: String?, theme: Map<String, String>) = buttonColorsFor(
  when (role) {
    "primary" -> ButtonDefaults.buttonColors()
    "destructive" -> ButtonDefaults.buttonColors(
      containerColor = glanceColor("critical", theme),
      contentColor = Color.Black,
      secondaryContentColor = Color.Black,
      iconColor = Color.Black,
    )
    else -> ButtonDefaults.filledTonalButtonColors()
  },
  roleOutline(role, theme),
)

/** The colours of a round button for a button role; an outline while dimmed. */
@Composable
private fun roundButtonColors(role: String?, theme: Map<String, String>) = iconButtonColorsFor(
  when (role) {
    "primary" -> IconButtonDefaults.filledIconButtonColors()
    "destructive" -> IconButtonDefaults.filledIconButtonColors(
      containerColor = glanceColor("critical", theme),
      contentColor = Color.Black,
    )
    else -> IconButtonDefaults.filledTonalIconButtonColors()
  },
  roleOutline(role, theme),
)

/** The outline of a button of a role while dimmed: its colour, or the grey outline. */
@Composable
private fun roleOutline(role: String?, theme: Map<String, String>): Color? = when (role) {
  "primary" -> MaterialTheme.colorScheme.primary
  "destructive" -> glanceColor("critical", theme)
  else -> null
}

/**
 * A button. With iconOnly and an icon this shell knows: the round IconButton
 * of Wear Material 3, Wear's control for a single icon, with the glyph and the
 * label as its content description, at the default size, or the small size in
 * a row of three (IconButtonDefaults, developer.android.com/reference/kotlin/androidx/wear/compose/material3/IconButtonDefaults).
 * Otherwise inside a row: a CompactButton with the label after the glyph.
 * Elsewhere: a full-width Button, Wear's control for an action with a text
 * label, and the counterpart of the full-width watchOS button.
 */
@Composable
private fun ButtonNode(
  node: BodyNode.Button,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  place: NodePlace,
) {
  // A name this shell does not know leaves the button without a glyph, and
  // an icon-only button with its label.
  val vector = iconVector(node.icon)
  val press = { model.send(node.onTap, null, renderId) }
  val source = if (node.primaryAction) remember { MutableInteractionSource() } else null
  val gesture = rememberPrimaryGesture(node)
  when {
    node.iconOnly && vector != null -> IconButton(
      onClick = press,
      interactionSource = source,
      colors = roundButtonColors(node.role, theme),
      border = buttonBorderFor(roleOutline(node.role, theme)),
      modifier = Modifier
        .size(if (place.crowded) IconButtonDefaults.SmallButtonSize else IconButtonDefaults.DefaultButtonSize)
        .pressedByGesture(node, gesture, source, press)
        .semantics { contentDescription = node.label }
        .testTag("wear-button:" + node.label),
    ) { GestureHint(gesture) { GlyphIcon(vector, node.icon ?: "", null, InlineIconSize, decorative = true) } }
    place.inRow -> CompactButton(
      onClick = press,
      interactionSource = source,
      colors = chipColors(node.role, theme),
      border = buttonBorderFor(roleOutline(node.role, theme)),
      modifier = Modifier.pressedByGesture(node, gesture, source, press).testTag("wear-button:" + node.label),
      icon = vector?.let { v -> { GlyphIcon(v, node.icon ?: "", null, InlineIconSize, decorative = true) } },
      label = { GestureHint(gesture) { Text(node.label, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
    )
    else -> Button(
      onClick = press,
      interactionSource = source,
      colors = chipColors(node.role, theme),
      border = buttonBorderFor(roleOutline(node.role, theme)),
      modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp).pressedByGesture(node, gesture, source, press),
      icon = vector?.let { v -> { GlyphIcon(v, node.icon ?: "", null, InlineIconSize, decorative = true) } },
      label = {
        GestureHint(gesture, Modifier.fillMaxWidth()) {
          Text(
            node.label,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth(),
          )
        }
      },
    )
  }
}

/** Renders one node's content (no lazy-list item wrapper), so cards can nest. */
@Composable
private fun RenderNodeContent(
  node: BodyNode,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
  place: NodePlace = FullWidth,
  /** The node as the payload has it: [node] is drawn, with the dimmed placeholder while dimmed. */
  payload: BodyNode = node,
) {
  val dimmed = LocalDimmed.current
  when (node) {
    is BodyNode.Text -> {
      val padding = Modifier.padding(vertical = if (place.grouped) 0.dp else 4.dp)
      val layout = if (LocalLayoutDirection.current == LayoutDirection.Rtl) "rtl" else "ltr"
      val own = remember(node.value) { ownDirection(node.value) }
      // Only a text at a side whose words read the other way can be a
      // paragraph that aligns by its own language ([lineAlign]); it counts
      // its lines as it is laid out, and any other text keeps no state.
      val counted = place.align != "center" && own != null && own != layout
      var lines by remember(node.value) { mutableIntStateOf(0) }
      val line = @Composable { modifier: Modifier, value: String ->
        Text(
          text = value,
          style = when (node.role) {
            "title" -> MaterialTheme.typography.titleMedium
            "caption" -> MaterialTheme.typography.bodyMedium
            else -> MaterialTheme.typography.bodyLarge
          },
          color = glanceColor(node.color, theme),
          textAlign = textAlignOf(lineAlign(place.align, layout, own, if (counted) lines else 1)),
          // A value on its way out (the motion hint) counts no lines.
          onTextLayout = { if (counted && value == node.value) lines = it.lineCount },
          modifier = modifier,
        )
      }
      // With the motion hint, a change of the payload's value crossfades ([MovingValue]).
      val text = @Composable { modifier: Modifier ->
        if (node.animate == ANIMATE_VALUE) {
          val value = (payload as? BodyNode.Text)?.value ?: node.value
          MovingValue(value, node.value, alignmentOf(place.align)) { line(modifier, it) }
        } else {
          line(modifier, node.value)
        }
      }
      // A text at a side of the width is kept inside the round edge.
      if (!place.inRow && place.align != "center") {
        EdgeLine(place.align, padding) { text(Modifier) }
      } else {
        text(Modifier.fillWidthOutsideRow(place).then(padding))
      }
    }
    is BodyNode.Metric -> MetricTile(node, theme, place, (payload as? BodyNode.Metric)?.value ?: node.value)
    // Entries of a list inside a card, each composed under its identity.
    is BodyNode.ListView -> Column(Modifier.fillMaxWidth()) {
      val identities = itemIdentities(node.items)
      node.items.forEachIndexed { index, entry ->
        key(identities[index]) { ListEntryChip(node, entry, model, renderId) }
      }
    }
    is BodyNode.Button -> ButtonNode(node, model, theme, renderId, place)
    is BodyNode.ProgressRing -> ProgressRing(node, theme)
    BodyNode.Spacer -> Spacer(Modifier.height(12.dp))
    // The Wear Material 3 SwitchButton: a switch (track and thumb) so it reads
    // as a toggle, not a button; while dimmed the button and the switch are
    // outlines.
    is BodyNode.Toggle -> SwitchButton(
      modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).then(
        dimmed?.let { Modifier.border(1.dp, dimmedOutline(it), SwitchButtonDefaults.switchButtonShape) }
          ?: Modifier,
      ),
      checked = node.value,
      onCheckedChange = { model.send(node.onChange, it.toString(), renderId) },
      label = { Text(node.label) },
      colors = switchColorsFor(),
    )
    // A card that is not a button (the Card of Wear Material 3 takes a tap):
    // the card's surface colour and shape around its children.
    is BodyNode.Card -> Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
        .then(
          if (dimmed == null) {
            Modifier.background(MaterialTheme.colorScheme.surfaceContainerLow, MaterialTheme.shapes.large)
          } else {
            Modifier.border(1.dp, dimmedOutline(dimmed), MaterialTheme.shapes.large)
          },
        )
        .padding(12.dp),
    ) {
      RenderNodes(identified(node.body), model, theme, renderId)
    }
    is BodyNode.Stack -> StackGroup(node, model, theme, renderId, place.inRow)
    is BodyNode.Row -> RowGroup(node, model, theme, renderId)
    // At the start of the width, kept inside the round edge.
    is BodyNode.SectionHeader -> EdgeLine(
      "start",
      Modifier.padding(top = 10.dp, bottom = 2.dp).semantics { heading() },
    ) {
      Text(
        text = node.label.uppercase(),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
    }
    BodyNode.Divider -> Box(
      Modifier.fillMaxWidth().padding(vertical = 8.dp).height(1.dp).background(MaterialTheme.colorScheme.outlineVariant)
    )
    is BodyNode.Icon -> {
      val vector = iconVector(node.name)
      if (vector == null) {
        Text(
          text = "unsupported: icon " + node.name,
          style = MaterialTheme.typography.bodyExtraSmall,
        )
      } else {
        Box(
          contentAlignment = when (place.align) {
            "start" -> Alignment.CenterStart
            "end" -> Alignment.CenterEnd
            else -> Alignment.Center
          },
          modifier = Modifier.fillWidthOutsideRow(place).padding(vertical = 4.dp),
        ) {
          GlyphIcon(vector, node.name, glanceColor(node.color, theme), iconSize(node.size))
        }
      }
    }
    is BodyNode.Image -> BundledImage(node, place.inRow)
    is BodyNode.Slider -> SliderRow(node, model, theme, renderId)
    is BodyNode.Stepper -> StepperRow(node, model, renderId)
    is BodyNode.Chip -> ChipFlow(listOf(IdentifiedNode("i:0", node)), model, renderId, place)
    is BodyNode.Picker -> PickerField(node, model)
    is BodyNode.PickerGroup -> PickerGroupField(node, model)
    is BodyNode.Input -> InputField(node)
    is BodyNode.Unknown -> Text(
      text = "unsupported: " + node.type,
      style = MaterialTheme.typography.bodyExtraSmall,
    )
  }
}

/**
 * A labelled value: caption label, large value, small unit — the watch stat
 * tile. [payloadValue] is the payload's value, which [node] draws as the
 * dimmed placeholder while dimmed.
 */
@Composable
private fun MetricTile(node: BodyNode.Metric, theme: Map<String, String>, place: NodePlace, payloadValue: String) {
  Column(
    horizontalAlignment = horizontalOf(place.align),
    // Label, value and unit are read as one item.
    modifier = Modifier.fillWidthOutsideRow(place).padding(vertical = 6.dp).semantics(mergeDescendants = true) {},
  ) {
    Text(
      text = node.label.uppercase(),
      style = MaterialTheme.typography.bodySmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    // In a row, the 24 sp style. The row plan cases (render-tree-cases.ts)
    // hold the widths, computed from the platform's fonts, behind the choice.
    val valueStyle = if (place.inRow) MaterialTheme.typography.displaySmall else MaterialTheme.typography.displayMedium
    val valueColor = glanceColor(node.color, theme)
    val unitColor = MaterialTheme.colorScheme.onSurfaceVariant
    val unitStyle = MaterialTheme.typography.bodyMedium
    // Value and unit are one text, on one baseline, ordered by the
    // bidirectional algorithm: a number keeps its place before a unit in
    // Latin letters on a right-to-left layout ("148 bpm"), and a unit in
    // Hebrew or Arabic reads from the right after the number, as Android's
    // guidance on bidirectional text asks for numbers inside text
    // (developer.android.com/training/basics/supporting-devices/languages).
    // Two texts side by side were mirrored with the layout: "bpm 148".
    val number = @Composable { value: String ->
      Text(
        text = buildAnnotatedString {
          withStyle(valueStyle.toSpanStyle().copy(color = valueColor)) { append(value) }
          node.unit?.let {
            withStyle(unitStyle.toSpanStyle().copy(color = unitColor)) { append(" " + it) }
          }
        },
        style = valueStyle,
      )
    }
    // With the motion hint, a change of the payload's value crossfades the
    // value with its unit, which are one text ([MovingValue]).
    if (node.animate == ANIMATE_VALUE) {
      MovingValue(payloadValue, node.value, alignmentOf(place.align), { value ->
        value + (node.unit?.let { " $it" } ?: "")
      }) { number(it) }
    } else {
      number(node.value)
    }
  }
}

/**
 * Whether the shell's own drawing keeps still: while the screen is dimmed,
 * where the always-on guidance asks to "pause or remove all animations in
 * ambient mode, including animated progress indicators"
 * (developer.android.com/training/wearables/always-on), and when the system
 * asks for no motion: the reduce-motion setting ([LocalReduceMotion], "turns
 * off animations and screen movements") or animators turned off (the
 * animator duration scale at 0, or Battery Saver,
 * developer.android.com/reference/android/animation/ValueAnimator#areAnimatorsEnabled()).
 */
internal fun keepsStill(dimmed: Boolean, reduceMotion: Boolean, animatorsEnabled: Boolean): Boolean =
  dimmed || reduceMotion || !animatorsEnabled

/** [keepsStill] for the screen as it is drawn now. */
@Composable
private fun drawsStill(): Boolean =
  keepsStill(LocalDimmed.current != null, LocalReduceMotion.current, ValueAnimator.areAnimatorsEnabled())

/** The system asks for no motion: the reduce-motion setting, or animators turned off ([keepsStill]). */
@Composable
private fun reducesMotion(): Boolean = keepsStill(false, LocalReduceMotion.current, ValueAnimator.areAnimatorsEnabled())

/** The payload value a node drew last, the value drawn, and the generation of its drawing ([stillGeneration]). */
private class DrawnValue(var payload: Any?, var drawn: Any?, var generation: Int = 0)

/**
 * The generation of a node's drawing of a value. A change of the drawn value
 * moves only when the payload's value changed and the frame may move
 * ([LocalMotion]); any other change (one the gate stops, or the dimmed
 * placeholder coming and going while the payload's value stays) starts a new
 * generation, and the composable keyed by it is new, so it draws the value
 * at once with nothing to move from.
 */
@Composable
private fun stillGeneration(payload: Any?, drawn: Any?): Int {
  val moves = LocalMotion.current
  val last = remember { DrawnValue(payload, drawn) }
  if (drawn != last.drawn && (!moves || payload == last.payload)) last.generation += 1
  last.payload = payload
  last.drawn = drawn
  return last.generation
}

/**
 * A value with the motion hint: a change crossfades the whole value, with
 * the fast effects of the Material 3 motion scheme ("applied to animations
 * that have strict limits and which shouldn't overshoot their targets - such
 * as color or alpha animations",
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/MotionScheme),
 * in AnimatedContent ("animates its content as it changes based on a target
 * state", developer.android.com/develop/ui/compose/animation/composables-modifiers).
 * The size follows the new value at once, so nothing moves around it, and
 * assistive technology reads the new value at once. A change the gate
 * stops is drawn at once ([stillGeneration]). [payload] is the payload's
 * value, [drawn] what is drawn (the dimmed placeholder, or the value).
 */
@Composable
private fun MovingValue(
  payload: String,
  drawn: String,
  alignment: Alignment,
  spoken: (String) -> String = { it },
  content: @Composable (String) -> Unit,
) {
  val fade = MaterialTheme.motionScheme.fastEffectsSpec<Float>()
  key(stillGeneration(payload, drawn)) {
    AnimatedContent(
      targetState = drawn,
      transitionSpec = { (fadeIn(fade) togetherWith fadeOut(fade)).using(null) },
      contentAlignment = alignment,
      label = "value",
      modifier = Modifier.clearAndSetSemantics { text = AnnotatedString(spoken(drawn)) },
    ) { content(it) }
  }
}

/** Where a value sits in its place: start, centre or end of the width. */
private fun alignmentOf(align: String): Alignment = when (align) {
  "start" -> Alignment.CenterStart
  "end" -> Alignment.CenterEnd
  else -> Alignment.Center
}

/**
 * A progress ring with its label centered inside, matching the watchOS Gauge.
 * The Material 3 indicator animates every change of its value ("Progress
 * changes are animated",
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/CircularProgressIndicator.composable);
 * where the screen keeps still ([drawsStill]) the ring is drawn with the
 * indicator's own drawing instead, which draws the value at once
 * (drawCircularProgressIndicator: "Draw a simple non-animating circular
 * progress indicator",
 * developer.android.com/reference/kotlin/androidx/wear/compose/material3/package-summary).
 * While the screen is on, a change the motion gate stops ([LocalMotion]: the
 * first render of a screen, a push or a pop, the render after a control's
 * change) is drawn by a new indicator, which draws its first value at once.
 */
@Composable
private fun ProgressRing(node: BodyNode.ProgressRing, theme: Map<String, String>) {
  Box(
    contentAlignment = Alignment.Center,
    // Read as one progress item: the value, and the label when there is one.
    modifier = Modifier.size(74.dp).padding(vertical = 6.dp).semantics(mergeDescendants = true) {
      progressBarRangeInfo = ProgressBarRangeInfo(node.value.toFloat().coerceIn(0f, 1f), 0f..1f)
    },
  ) {
    val progress = node.value.toFloat()
    // The indicator takes the lambda once, into a snapshot flow, and follows
    // only the states the lambda reads: a plain number would never move it.
    val shown = rememberUpdatedState(progress)
    val colors = ProgressIndicatorDefaults.colors(
      indicatorColor = glanceColor(node.color, theme),
      trackColor = if (LocalDimmed.current == null) Color(0x22FFFFFF) else Color.Transparent,
    )
    if (drawsStill()) {
      Spacer(
        Modifier.fillMaxSize().drawBehind {
          drawCircularProgressIndicator(progress = progress, colors = colors, strokeWidth = RingStroke)
        },
      )
    } else {
      // A change the motion gate stops draws a new indicator, whose first value is not animated.
      key(stillGeneration(node.value, node.value)) {
        CircularProgressIndicator(
          progress = { shown.value },
          modifier = Modifier.fillMaxSize(),
          colors = colors,
          strokeWidth = RingStroke,
        )
      }
    }
    node.label?.let {
      Text(
        text = it,
        style = MaterialTheme.typography.bodyExtraSmall,
        color = MaterialTheme.colorScheme.onBackground,
        textAlign = TextAlign.Center,
      )
    }
  }
}

/** The width of a progress ring's stroke. */
private val RingStroke = 6.dp

/**
 * A semantic colour. While dimmed the colours are toned down; the accent
 * already is, through the dimmed theme.
 */
@Composable
private fun glanceColor(name: String?, theme: Map<String, String>): Color {
  val full = fullGlanceColor(name, theme)
  val dimmed = LocalDimmed.current ?: return full
  return when (name) {
    null, "default", "muted", "accent" -> full
    else -> dimmedTone(full, dimmed)
  }
}

@Composable
private fun fullGlanceColor(name: String?, theme: Map<String, String>): Color {
  // An app theme override wins for any semantic name; else the brand default.
  if (name != null) themeColor(theme, name)?.let { return it }
  return when (name) {
    "accent" -> MaterialTheme.colorScheme.primary
    "positive" -> BrandGreen
    "warning" -> Color(0xFFF0BE3C)
    "critical" -> BrandCritical
    "muted" -> MaterialTheme.colorScheme.onSurfaceVariant
    else -> MaterialTheme.colorScheme.onBackground
  }
}
