package wearjs.shell

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

/**
 * Links: a URL of one of the app's schemes (wear.config.json links.schemes)
 * opens the app at a screen, `<scheme>://open/<route>?<key>=<value>…`. The
 * activity has one VIEW/DEFAULT/BROWSABLE intent filter per scheme
 * (developer.android.com/training/app-links/deep-linking), so an app that
 * starts an ACTION_VIEW intent with such a URI can send one;
 * RemoteActivityHelper does this from a phone. WearOpen.read hands the URL
 * of a VIEW intent here.
 *
 * The URL comes from outside the app. It is read into an open request of
 * the source `url`, with the route, the query values as strings and
 * `detail.url`, and submitted to WearOpen like every other request: no part
 * of it becomes script text, and the script checks it as every request (the
 * route must declare open, whose function converts the strings). An intent
 * filter is not a security boundary (an explicit intent can carry any data:
 * developer.android.com/privacy-and-security/security-tips), so the scheme
 * and the host are checked again here, and anything that is not exactly the
 * form above is refused with a log line that does not repeat the URL.
 */
object WearLinks {
  /** The schemes of wear.config.json links.schemes. */
  val SCHEMES: Set<String> = setOf(__WEAR_TOKEN_LINK_SCHEMES__)
  /** The host of every link. */
  const val HOST = "open"
  /** The longest URL read. */
  const val MAX_URL_LENGTH = 4096
  /** The longest route, as a notification's open allows. */
  const val MAX_ROUTE_LENGTH = 64

  /** A link: the route and its params, each value a string. */
  class Link(val route: String, val params: JSONObject)

  /** What [parse] made of a URL: a link, or why it is not one. */
  class Parsed(val link: Link?, val problem: String?)

  /**
   * The URL of a VIEW intent for the activity. An intent that is not fresh
   * (an activity the system restored, or brought back from recents) was read
   * before. Returns whether a request was submitted.
   */
  fun receive(url: String?, fresh: Boolean, schemes: Set<String> = SCHEMES): Boolean {
    if (!fresh) return false
    val parsed = if (url == null) Parsed(null, "it has no URL") else parse(url, schemes)
    val link = parsed.link
    if (url == null || link == null) {
      WearOpen.log("ignored a link: ${parsed.problem}")
      return false
    }
    return WearOpen.submit("url", link.route, link.params, JSONObject().put("url", url))
  }

  /** The link [url] is, or why it is not one of [schemes]. */
  fun parse(url: String, schemes: Set<String> = SCHEMES): Parsed {
    fun refuse(problem: String) = Parsed(null, problem)
    if (url.length > MAX_URL_LENGTH) return refuse("it is longer than $MAX_URL_LENGTH characters")
    // `!` to `~` only, so no space or control character: anything else in a
    // link is percent-encoded.
    if (url.any { it < '!' || it > '~' }) return refuse("it holds a character outside ! to ~")
    val colon = url.indexOf(':')
    if (colon <= 0 || url.substring(0, colon) !in schemes) return refuse("its scheme is not one of this app")
    val rest = url.substring(colon + 1)
    if (!rest.startsWith("//")) return refuse("it is not <scheme>://$HOST/<route>")
    // A fragment is not part of the request.
    val target = rest.substring(2).substringBefore('#')
    val hostEnd = target.indexOfFirst { it == '/' || it == '?' }.let { if (it < 0) target.length else it }
    if (target.substring(0, hostEnd) != HOST) return refuse("its host is not \"$HOST\"")
    val path = target.substring(hostEnd).substringBefore('?')
    if (path.length < 2 || path[0] != '/' || path.indexOf('/', 1) >= 0) {
      return refuse("its path is not one route")
    }
    val route = decode(path.substring(1)) ?: return refuse("its route is not percent-encoded UTF-8")
    if (route.isEmpty() || route.length > MAX_ROUTE_LENGTH) {
      return refuse("its route is not 1 to $MAX_ROUTE_LENGTH characters")
    }
    val params = JSONObject()
    val query = target.substring(hostEnd).substringAfter('?', "")
    for (pair in query.split('&')) {
      if (pair.isEmpty()) continue
      val key = decode(pair.substringBefore('='))
      val value = decode(pair.substringAfter('=', ""))
      if (key == null || value == null) return refuse("a parameter is not percent-encoded UTF-8")
      if (key.isEmpty()) return refuse("a parameter has no name")
      if (params.has(key)) return refuse("a parameter is named twice")
      params.put(key, value)
    }
    return Parsed(Link(route, params), null)
  }

  /**
   * [text] with its percent escapes decoded as UTF-8; `+` stays `+`. Null
   * for an escape that is not two hex digits, or bytes that are not UTF-8.
   */
  fun decode(text: String): String? {
    if (text.indexOf('%') < 0) return text
    val bytes = ByteArrayOutputStream()
    var i = 0
    while (i < text.length) {
      val c = text[i]
      if (c != '%') {
        bytes.write(c.code)
        i += 1
        continue
      }
      if (i + 2 >= text.length) return null
      val high = Character.digit(text[i + 1], 16)
      val low = Character.digit(text[i + 2], 16)
      if (high < 0 || low < 0) return null
      bytes.write(high * 16 + low)
      i += 3
    }
    val decoder = Charsets.UTF_8.newDecoder()
      .onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT)
    return try {
      decoder.decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
    } catch (error: CharacterCodingException) {
      null
    }
  }
}
