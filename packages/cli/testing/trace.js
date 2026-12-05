// What a scripted run reads instead of the machine: a Date whose current
// time is a virtual clock, and a seeded generator for Math.random; and what
// a recording keeps of a call into the script and of an operation it sends
// out; and a render as text. It runs inside the engine under test, before
// driver.js, and in a recording on the watch, before recorder.js. It is ES5
// so that it runs unchanged in QuickJS, in Rhino and in Node.
;(function (global) {
  'use strict'

  /**
   * A Date constructor that takes the current time from `now()`: `new Date()`,
   * `Date()` and `Date.now()`. Every other form is the engine's: `new Date(ms)`,
   * `new Date(text)`, the fields form, `Date.parse`, `Date.UTC` and the
   * prototype, which it shares, so `instanceof Date` holds for every date.
   */
  function virtualDate(EngineDate, now) {
    // The constructor returns the engine's object, so dates are the engine's.
    var VirtualDate = function Date(a, b, c, d, e, f, g) {
      if (!(this instanceof VirtualDate)) return new EngineDate(now()).toString()
      switch (arguments.length) {
        case 0:
          return new EngineDate(now())
        case 1:
          return new EngineDate(a)
        case 2:
          return new EngineDate(a, b)
        case 3:
          return new EngineDate(a, b, c)
        case 4:
          return new EngineDate(a, b, c, d)
        case 5:
          return new EngineDate(a, b, c, d, e)
        case 6:
          return new EngineDate(a, b, c, d, e, f)
        default:
          return new EngineDate(a, b, c, d, e, f, g)
      }
    }
    VirtualDate.prototype = EngineDate.prototype
    VirtualDate.now = function now_() {
      return now()
    }
    VirtualDate.parse = EngineDate.parse
    VirtualDate.UTC = EngineDate.UTC
    Object.defineProperty(EngineDate.prototype, 'constructor', {
      value: VirtualDate,
      writable: true,
      configurable: true,
      enumerable: false,
    })
    return VirtualDate
  }

  // The low 32 bits of a * b, without Math.imul.
  function multiply(a, b) {
    var high = ((a >>> 16) * b) & 0xffff
    return ((a & 0xffff) * b + high * 0x10000) | 0
  }

  /**
   * A 32-bit generator (mulberry32) that starts from `state`. `next()` returns
   * a number in [0, 1); `state()` is what a later generator starts from to go
   * on with the same sequence.
   */
  function seededRandom(state) {
    var t = state | 0
    return {
      next: function () {
        t = (t + 0x6d2b79f5) | 0
        var r = multiply(t ^ (t >>> 15), t | 1)
        r = (r + multiply(r ^ (r >>> 7), r | 61)) ^ r
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296
      },
      state: function () {
        return t
      },
    }
  }

  /**
   * One argument of a call into the script, typed in its first two
   * characters, as a shell passes it: a string, a number, a boolean or
   * undefined.
   */
  function encode(value) {
    if (value === undefined) return 'u:'
    if (typeof value === 'boolean') return value ? 'b:1' : 'b:0'
    if (typeof value === 'number') return 'n:' + String(value)
    return 's:' + String(value)
  }

  /** A 32-bit digest of a text (FNV-1a over its UTF-16 code units), as 8 hex digits. */
  function digest(text) {
    var hash = 0x811c9dc5 | 0
    var value = String(text)
    for (var i = 0; i < value.length; i++) {
      hash = multiply(hash ^ value.charCodeAt(i), 0x01000193)
    }
    var hex = (hash >>> 0).toString(16)
    return '00000000'.slice(hex.length) + hex
  }

  /** A text with every character above 0x7f written as a \u escape, for JSON text. */
  function ascii(text) {
    return text.replace(/[\u0080-\uffff]/g, function (char) {
      var hex = char.charCodeAt(0).toString(16)
      return '\\u' + '0000'.slice(hex.length) + hex
    })
  }

  // The level of a console text: the prefix bootstrap.js writes, or "log".
  function consoleLevel(text) {
    var match = /^(debug|warn|error): /.exec(text)
    return match === null ? 'log' : match[1]
  }

  /**
   * An operation the script sent through __wearHost, as a recording keeps
   * it: its kind and identity, and a digest of the data it carried. Null for
   * an operation that is not kept: the developer-tools posts and the
   * operations of a harness. A console text counts by its first line: the
   * rest of an error's text is its stack, which differs by engine and by
   * caller.
   */
  function operation(op, a, b, c, d) {
    var spec
    switch (op) {
      case 'bridge':
        return ['bridge', String(b), String(c), String(a), digest(d === undefined ? '' : d)]
      case 'timer.set':
        spec = JSON.parse(a)
        return ['timer.set', spec.id, spec.ms || 0, spec.repeat === true]
      case 'timer.clear':
        return ['timer.clear', Number(a)]
      case 'fetch':
        spec = JSON.parse(a)
        return [
          'fetch',
          spec.id,
          String(spec.method),
          String(spec.url),
          digest(JSON.stringify([spec.headers || {}, spec.body === undefined ? null : spec.body])),
        ]
      case 'console':
        return ['console', consoleLevel(String(a)), digest(String(a).split('\n')[0])]
      case 'incompatible':
        return ['incompatible', String(a)]
      default:
        return null
    }
  }

  var has = function (object, key) {
    return Object.prototype.hasOwnProperty.call(object, key)
  }
  var isArray = function (value) {
    return Object.prototype.toString.call(value) === '[object Array]'
  }

  var INDENT = '  '

  function repeat(text, count) {
    var out = ''
    for (var i = 0; i < count; i++) out += text
    return out
  }

  function scalar(value) {
    return typeof value === 'string' ? JSON.stringify(value) : String(value)
  }

  function isNodeList(value) {
    if (!isArray(value) || value.length === 0) return false
    for (var i = 0; i < value.length; i++) {
      if (value[i] === null || typeof value[i] !== 'object' || typeof value[i].type !== 'string') {
        return false
      }
    }
    return true
  }

  function isHandler(name, value) {
    return typeof value === 'string' && /^on[A-Z]/.test(name)
  }

  // The props of `item` after the ones `skip` names, as ` name=value`; a
  // handler prints as its name, without its id.
  function props(item, skip) {
    var out = ''
    for (var name in item) {
      if (!has(item, name) || skip[name]) continue
      var value = item[name]
      if (value === undefined) continue
      if (isHandler(name, value)) out += ' ' + name
      else if (value === null || typeof value !== 'object') out += ' ' + name + '=' + scalar(value)
      else out += ' ' + name + '=' + JSON.stringify(value)
    }
    return out
  }

  function printNodes(nodes, depth, lines) {
    for (var i = 0; i < nodes.length; i++) printNode(nodes[i], depth, lines)
  }

  function printNode(node, depth, lines) {
    var named =
      typeof node.title === 'string' ? 'title' : typeof node.label === 'string' ? 'label' : ''
    var line = repeat(INDENT, depth) + node.type
    if (typeof node.key === 'string') line += ' #' + node.key
    if (named !== '') line += ' ' + JSON.stringify(node[named])
    var skip = { type: true, key: true }
    if (named !== '') skip[named] = true
    var children = []
    var rows = null
    for (var name in node) {
      if (!has(node, name) || skip[name]) continue
      if (isNodeList(node[name])) {
        children.push(node[name])
        skip[name] = true
      } else if (name === 'items' && isArray(node[name])) {
        rows = node[name]
        skip[name] = true
      }
    }
    lines.push(line + props(node, skip))
    if (rows !== null) {
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r]
        lines.push(
          repeat(INDENT, depth + 1) +
            '- ' +
            row.id +
            (typeof row.label === 'string' ? ' ' + JSON.stringify(row.label) : '') +
            props(row, { id: true, label: true }),
        )
      }
    }
    for (var c = 0; c < children.length; c++) printNodes(children[c], depth + 1, lines)
  }

  // A render as text, one node per line, independent of the schema: the
  // type, `#key`, the title or label, every other prop as name=value in the
  // order of the payload, a handler by its name only; children indented,
  // a list row as `- <id>`. The render id is left out, the theme too unless
  // `options.theme`.
  function treeText(render, options) {
    var screen = render.screen
    var head = 'screen'
    if (typeof screen.title === 'string') head += ' ' + JSON.stringify(screen.title)
    head += ' depth=' + render.depth
    if (render.canGoBack) head += ' back'
    var lines = [head]
    if (options && options.theme && render.theme)
      lines.push(INDENT + 'theme ' + JSON.stringify(render.theme))
    printNodes(screen.body || [], 1, lines)
    return lines.join('\n')
  }

  global.__wearTrace = {
    virtualDate: virtualDate,
    seededRandom: seededRandom,
    encode: encode,
    digest: digest,
    ascii: ascii,
    operation: operation,
    treeText: treeText,
  }
})(globalThis)
