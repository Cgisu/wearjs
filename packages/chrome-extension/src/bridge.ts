/**
 * Page-side code. It runs in the inspected page through
 * `chrome.devtools.inspectedWindow.eval`
 * (developer.chrome.com/docs/extensions/reference/api/devtools/inspectedWindow),
 * so it is plain ES2017 with no dependencies and leaves one global behind.
 */

/** The only global the bridge adds to the inspected page. */
export const BRIDGE_GLOBAL = '__wearDevtoolsBridge'

/** Events (and picks) kept between two polls; the oldest are dropped first. */
export const QUEUE_LIMIT = 2000

const BRIDGE_SOURCE = `(function (opts) {
  var g = globalThis;
  var b = g.${BRIDGE_GLOBAL};
  if (!b) {
    b = g.${BRIDGE_GLOBAL} = {
      limit: opts.limit, queue: [], dropped: 0, picks: [],
      hook: null, unsubscribe: null, wantPick: false, picking: false
    };
    b.push = function (event) {
      var text;
      try { text = JSON.stringify(event); } catch (error) { return; }
      if (typeof text !== 'string') { return; }
      b.queue.push(text);
      while (b.queue.length > b.limit) { b.queue.shift(); b.dropped++; }
    };
    b.attach = function () {
      var hook = g.__WEAR_DEVTOOLS__;
      if (!hook || typeof hook.subscribe !== 'function') { return false; }
      if (b.hook === hook) { return true; }
      if (b.unsubscribe) { try { b.unsubscribe(); } catch (error) {} b.unsubscribe = null; }
      b.hook = hook;
      try {
        var past = typeof hook.buffered === 'function' ? hook.buffered() : [];
        for (var i = 0; i < past.length; i++) { b.push(past[i]); }
      } catch (error) {}
      try { b.unsubscribe = hook.subscribe(b.push); } catch (error) {}
      return true;
    };
    b.bindPick = function () {
      if (!b.wantPick || b.picking) { return; }
      var page = g.__WEAR_PAGE__;
      if (!page || typeof page.onPick !== 'function') { return; }
      try {
        page.onPick(function (path) {
          if (typeof path !== 'string') { return; }
          b.picks.push(path);
          while (b.picks.length > b.limit) { b.picks.shift(); }
        });
        b.picking = true;
      } catch (error) {}
    };
    b.drain = function () {
      var attached = b.attach();
      b.bindPick();
      var out = '{"status":"' + (attached ? 'attached' : 'no-hook') + '","dropped":' + b.dropped +
        ',"picks":' + JSON.stringify(b.picks) + ',"events":[' + b.queue.join(',') + ']}';
      b.queue = [];
      b.dropped = 0;
      b.picks = [];
      return out;
    };
  }
  if (opts.pick) { b.wantPick = true; }
  return true;
})`

/** Install the bridge (a no-op when it is there); `pick` also listens for picks in the preview. */
export const installExpression = (pick: boolean): string =>
  `${BRIDGE_SOURCE}(${JSON.stringify({ limit: QUEUE_LIMIT, pick })})`

/** Empty the queue as a JSON string, or report `missing` after a page reload. */
export const POLL_EXPRESSION = `(function () {
  var b = globalThis.${BRIDGE_GLOBAL};
  return b ? b.drain() : '{"status":"missing"}';
})()`

// A value is embedded as the JSON text of its JSON text, i.e. a string literal
// that the page parses back. This keeps every key (including `__proto__`) an
// own property and never splices a value into code.
const embed = (value: unknown): string => {
  const text = JSON.stringify(value)
  return `JSON.parse(${JSON.stringify(text === undefined ? 'null' : text)})`
}

export const sendExpression = (command: unknown): string =>
  `(function () {
  var hook = globalThis.__WEAR_DEVTOOLS__;
  if (hook && typeof hook.send === 'function') { hook.send(${embed(command)}); }
})()`

// The page's own `highlight` outlines the node in every frame on show (both
// skins in compare mode, the mirror of a device session); `preview.highlight`
// is the fallback for a page that predates it.
export const highlightExpression = (path: string | null): string =>
  `(function () {
  var page = globalThis.__WEAR_PAGE__;
  if (page && typeof page.highlight === 'function') {
    page.highlight(${embed(path)});
  } else if (page && page.preview && typeof page.preview.highlight === 'function') {
    page.preview.highlight(${embed(path)});
  }
})()`
