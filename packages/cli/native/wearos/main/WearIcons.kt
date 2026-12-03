package wearjs.shell

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Vectors for the icon names that have no Material icon in material-icons-core. */
internal object WearIcons {
  private fun build(name: String, pathData: String, evenOdd: Boolean): ImageVector =
    ImageVector.Builder(
      name = name,
      defaultWidth = 24.dp,
      defaultHeight = 24.dp,
      viewportWidth = 24f,
      viewportHeight = 24f,
    ).addPath(
      pathData = addPathNodes(pathData),
      pathFillType = if (evenOdd) PathFillType.EvenOdd else PathFillType.NonZero,
      fill = SolidColor(Color.Black),
    ).build()

__WEAR_TOKEN_PATH_ICON_PROPERTIES__

  /** Every vector by semantic icon name, in table order. */
  val all: Map<String, () -> ImageVector> = linkedMapOf(
__WEAR_TOKEN_PATH_ICON_ENTRIES__
  )
}
