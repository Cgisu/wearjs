/**
 * Page-side code. It runs in the inspected page through
 * `chrome.devtools.inspectedWindow.eval`
 * (developer.chrome.com/docs/extensions/reference/api/devtools/inspectedWindow),
 * so it is plain ES2017 with no dependencies and leaves one global behind.
 * `eval` returns JSON values, and its documentation does not say that it waits
 * for a promise, so the answers of the page's asynchronous calls (source
 * positions, opening the editor) wait in the bridge and travel with the next
 * poll.
 */

/** The only global the bridge adds to the inspected page. */
export const BRIDGE_GLOBAL = '__wearDevtoolsBridge'

/** Events (and picks) kept between two polls; the oldest are dropped first. */
export const QUEUE_LIMIT = 2000

/** The answer to opening the editor on a page that has no dev server behind it. */
export const NO_EDITOR_MESSAGE =
  'This page cannot open files in an editor. Open the panel on a page served by wear dev.'

const BRIDGE_SOURCE = `(function (opts) {
  var g = globalThis;
  var b = g.${BRIDGE_GLOBAL};
  if (!b) {
    b = g.${BRIDGE_GLOBAL} = {
      limit: opts.limit, queue: [], dropped: 0, picks: [], answers: [],
      hook: null, unsubscribe: null, wantPick: false, picking: false,
      target: null, source: null, script: undefined, connectedAt: undefined,
      reset: false, lost: null, listed: ''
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
      b.detach();
      b.hook = hook;
      try {
        var past = typeof hook.buffered === 'function' ? hook.buffered() : [];
        for (var i = 0; i < past.length; i++) { b.push(past[i]); }
      } catch (error) {}
      try { b.unsubscribe = hook.subscribe(function (event) { if (b.target === null) { b.push(event); } }); } catch (error) {}
      return true;
    };
    b.detach = function () {
      if (b.unsubscribe) { try { b.unsubscribe(); } catch (error) {} }
      b.unsubscribe = null;
      b.hook = null;
    };
    // The device sessions the dev page lists, and the relay routes of one.
    b.relay = function () {
      var relay = g.__WEAR_DEV_SESSIONS__;
      return relay && typeof relay.list === 'function' ? relay : null;
    };
    b.sessions = function () {
      var relay = b.relay();
      if (!relay) { return []; }
      try {
        var list = relay.list();
        return Array.isArray(list) ? list.filter(function (item) { return item && typeof item.id === 'string'; }) : [];
      } catch (error) { return []; }
    };
    b.find = function (id) {
      var list = b.sessions();
      for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } }
      return null;
    };
    b.open = function () {
      var relay = b.relay();
      if (!relay || typeof g.EventSource !== 'function') { return; }
      var source;
      try { source = new g.EventSource(relay.eventsUrl(b.target)); } catch (error) { return; }
      b.source = source;
      source.onmessage = function (message) {
        if (b.source !== source) { return; }
        var event;
        try { event = JSON.parse(message.data); } catch (error) { return; }
        if (!event || typeof event.type !== 'string') { return; }
        if (event.type === 'hello') { b.script = typeof event.bundleId === 'string' ? event.bundleId : undefined; }
        b.push(event);
      };
    };
    b.close = function () {
      if (b.source) { try { b.source.close(); } catch (error) {} }
      b.source = null;
    };
    // Follow a device session (an id), or the app in the page (null). What
    // was queued for the other one is dropped.
    b.follow = function (id) {
      b.detach();
      b.close();
      b.queue = []; b.dropped = 0; b.picks = [];
      b.target = typeof id === 'string' ? id : null;
      b.script = undefined;
      b.connectedAt = undefined;
      // The list goes out again with the next poll; a poll dropped for the
      // change of target may have carried it.
      b.listed = '';
      if (b.target !== null) {
        var item = b.find(b.target);
        b.connectedAt = item ? item.connectedAt : undefined;
        b.open();
      }
    };
    // A session that is no longer listed returns the bridge to the page's app;
    // one whose app started its script again is read again from its start.
    b.check = function () {
      if (b.target === null) { return; }
      var item = b.find(b.target);
      if (!item) {
        b.lost = b.target;
        b.follow(null);
        b.reset = true;
        return;
      }
      if (b.connectedAt === undefined) {
        b.connectedAt = item.connectedAt;
      } else if (item.connectedAt !== b.connectedAt) {
        b.connectedAt = item.connectedAt;
        b.close();
        b.queue = []; b.dropped = 0;
        b.script = undefined;
        b.open();
        b.reset = true;
      }
    };
    // Whether the page shows what the bridge follows: highlight and picks
    // belong to the preview on show.
    b.onShow = function () {
      var page = g.__WEAR_PAGE__;
      var shown = page && page.target;
      var device = shown && shown.kind === 'device' && shown.session ? shown.session.id : null;
      return device === b.target;
    };
    b.sendDevice = function (command) {
      var relay = b.relay();
      // The dev page's own fetch: its global one is the app's.
      var send = relay && typeof relay.fetch === 'function' ? relay.fetch : g.fetch;
      if (!relay || typeof send !== 'function') { return; }
      try {
        send(relay.commandsUrl(b.target), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(command)
        }).catch(function () {});
      } catch (error) {}
    };
    // Ask the page (the dev server behind it) and keep the answer for the next poll.
    b.ask = function (id, kind, data) {
      var page = g.__WEAR_PAGE__;
      var settle = function (answer) { answer.id = id; b.answers.push(answer); };
      var call = null;
      try {
        if (kind === 'frames') {
          if (b.target !== null && page && typeof page.resolveDeviceFrames === 'function') {
            call = page.resolveDeviceFrames(b.target, data, b.script);
          } else if (b.target === null && page && typeof page.resolveFrames === 'function') {
            call = page.resolveFrames(data);
          }
          if (!call) { settle({ none: true }); return; }
        } else if (kind === 'open') {
          if (!page || typeof page.openInEditor !== 'function') { settle({ value: { message: opts.noEditor } }); return; }
          call = page.openInEditor(data.file, data.line, data.column);
        } else {
          settle({ none: true });
          return;
        }
        Promise.resolve(call).then(
          function (value) { settle({ value: value === undefined ? null : value }); },
          function () { settle({ failed: true }); }
        );
      } catch (error) { settle({ failed: true }); }
    };
    b.bindPick = function () {
      if (!b.wantPick || b.picking) { return; }
      var page = g.__WEAR_PAGE__;
      if (!page || typeof page.onPick !== 'function') { return; }
      try {
        page.onPick(function (path) {
          if (typeof path !== 'string' || !b.onShow()) { return; }
          b.picks.push(path);
          while (b.picks.length > b.limit) { b.picks.shift(); }
        });
        b.picking = true;
      } catch (error) {}
    };
    b.drain = function () {
      b.check();
      var attached = b.target === null ? b.attach() : b.source !== null;
      b.bindPick();
      var listed = JSON.stringify(b.sessions());
      var sessions = listed === b.listed ? 'null' : listed;
      b.listed = listed;
      var out = '{"status":"' + (attached ? 'attached' : 'no-hook') + '","dropped":' + b.dropped +
        ',"picks":' + JSON.stringify(b.picks) + ',"answers":' + JSON.stringify(b.answers) +
        ',"sessions":' + sessions + ',"target":' + JSON.stringify(b.target) +
        ',"reset":' + (b.reset ? 'true' : 'false') + ',"lost":' + JSON.stringify(b.lost) +
        ',"events":[' + b.queue.join(',') + ']}';
      b.queue = [];
      b.dropped = 0;
      b.picks = [];
      b.answers = [];
      b.reset = false;
      b.lost = null;
      return out;
    };
  }
  if (opts.pick) { b.wantPick = true; }
  return true;
})`

/** Install the bridge (a no-op when it is there); `pick` also listens for picks in the preview. */
export const installExpression = (pick: boolean): string =>
  `${BRIDGE_SOURCE}(${JSON.stringify({ limit: QUEUE_LIMIT, pick, noEditor: NO_EDITOR_MESSAGE })})`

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

// A command goes to what the bridge follows: the app in the page through its
// hook, or a device session through the dev server's relay.
export const sendExpression = (command: unknown): string =>
  `(function () {
  var b = globalThis.${BRIDGE_GLOBAL};
  var command = ${embed(command)};
  if (b && b.target !== null) { b.sendDevice(command); return; }
  var hook = globalThis.__WEAR_DEVTOOLS__;
  if (hook && typeof hook.send === 'function') { hook.send(command); }
})()`

// The page's own `highlight` outlines the node in every frame on show (both
// skins in compare mode, the mirror of a device session); `preview.highlight`
// is the fallback for a page that predates it. Nothing is outlined while the
// page shows another target than the panel.
export const highlightExpression = (path: string | null): string =>
  `(function () {
  var b = globalThis.${BRIDGE_GLOBAL};
  if (b && !b.onShow()) { return; }
  var page = globalThis.__WEAR_PAGE__;
  if (page && typeof page.highlight === 'function') {
    page.highlight(${embed(path)});
  } else if (page && page.preview && typeof page.preview.highlight === 'function') {
    page.preview.highlight(${embed(path)});
  }
})()`

/** Follow a device session (its id) or the app in the page (`null`). False without a bridge. */
export const followExpression = (session: string | null): string =>
  `(function () {
  var b = globalThis.${BRIDGE_GLOBAL};
  if (!b) { return false; }
  b.follow(${embed(session)});
  return true;
})()`

/** Ask the page for source positions (`frames`) or to open the editor (`open`). False without a bridge. */
export const askExpression = (id: number, kind: 'frames' | 'open', data: unknown): string =>
  `(function () {
  var b = globalThis.${BRIDGE_GLOBAL};
  if (!b) { return false; }
  b.ask(${JSON.stringify(id)}, ${JSON.stringify(kind)}, ${embed(data)});
  return true;
})()`
