package wearjs.shell

import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WearIconsTest {

  @Test
  fun buildsEveryCustomVector() {
    val expected = listOf(__WEAR_TOKEN_PATH_ICON_NAMES__)
    assertEquals(expected, WearIcons.all.keys.toList())
    for ((name, vector) in WearIcons.all) {
      val built = vector()
      assertEquals(name, built.name)
      assertEquals(24.dp, built.defaultWidth)
      assertEquals(24.dp, built.defaultHeight)
      assertEquals(24f, built.viewportWidth, 0f)
      assertEquals(24f, built.viewportHeight, 0f)
      assertEquals("one path for $name", 1, built.root.size)
    }
  }

  @Test
  fun buildsEachVectorOnce() {
    for ((name, vector) in WearIcons.all) {
      assertTrue("$name is cached", vector() === vector())
    }
  }
}
