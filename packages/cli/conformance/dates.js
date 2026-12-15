/* global console */
// The Date that the recorder installs (testing/recorder.js), in the engine
// under test: every form other than the current time is the engine's, so a
// recording adds no fault. Each check is true in every engine; the
// transcript holds the names of those that are not.
;(function () {
  'use strict'
  var at = Date.UTC(2026, 11, 4, 9, 5)
  var checks = {
    instance: new Date() instanceof Date,
    tag: Object.prototype.toString.call(new Date()) === '[object Date]',
    constructor: new Date().constructor === Date,
    prototype: Object.getPrototypeOf(new Date(0)) === Date.prototype,
    utc: at === 1796375100000,
    parseIso: Date.parse('2026-12-04T09:05:00Z') === at,
    parseBad: isNaN(Date.parse('not a date')),
    fromText: new Date('2026-12-04T09:05:00Z').getTime() === at,
    fromNumber: new Date(at).getTime() === at,
    fromDate: new Date(new Date(at)).getTime() === at,
    fields: new Date(2026, 11, 4, 9, 5, 7, 11).getHours() === 9,
    fieldsTwo: new Date(2026, 11).getMonth() === 11,
    // A day past the end of the month is in the next one (nextRepeat of the notifications plugin).
    dayAfter:
      new Date(2026, 11, 32).getFullYear() === 2027 &&
      new Date(2026, 11, 32).getMonth() === 0 &&
      new Date(2026, 11, 32).getDate() === 1,
    weekday: new Date(2026, 11, 15).getDay() === 2,
    iso: new Date(0).toISOString() === '1970-01-01T00:00:00.000Z',
    json: JSON.stringify({ at: new Date(0) }) === '{"at":"1970-01-01T00:00:00.000Z"}',
    call: typeof Date() === 'string',
    now: typeof Date.now() === 'number' && Date.now() === new Date().getTime(),
    length: Date.length === 7,
    offset: new Date(0).getTimezoneOffset() === new Date(0).getTimezoneOffset(),
  }
  var failed = []
  for (var name in checks) {
    if (Object.prototype.hasOwnProperty.call(checks, name) && checks[name] !== true) {
      failed.push(name)
    }
  }
  console.warn('dates: ' + (failed.length === 0 ? 'as the engine' : 'differ: ' + failed.join(', ')))
})()
