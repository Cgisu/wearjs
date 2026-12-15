/* global __scenario */
// The engine facts: what the standard library holds and which regular
// expressions the engine accepts, read in the engine's own scope after
// bootstrap.js, then the language behaviour of the lowered fixture
// (semantics.ts), which the app files of this run evaluate.
;(function (global) {
  'use strict'

  // Functions the runtime packages call (a spec keeps this list complete),
  // then names known to differ between engines.
  var LIBRARY = [
    // Globals.
    'globalThis',
    'Promise',
    'Map',
    'Set',
    'WeakMap',
    'WeakSet',
    'Symbol',
    'JSON',
    'Math',
    'Date',
    'Error',
    'TypeError',
    'RangeError',
    'SyntaxError',
    'ArrayBuffer',
    'Uint8Array',
    'DataView',
    'BigInt',
    'encodeURIComponent',
    'decodeURIComponent',
    'escape',
    'Function',
    'Proxy',
    'Reflect',
    'queueMicrotask',
    'structuredClone',
    'Intl',
    'TextEncoder',
    'TextDecoder',
    'URL',
    'URLSearchParams',
    'AbortController',
    'WeakRef',
    'FinalizationRegistry',
    'AggregateError',
    'atob',
    'btoa',
    // Statics.
    'Object.assign',
    'Object.create',
    'Object.defineProperty',
    'Object.entries',
    'Object.freeze',
    'Object.fromEntries',
    'Object.getOwnPropertyDescriptor',
    'Object.getOwnPropertyDescriptors',
    'Object.getOwnPropertyNames',
    'Object.getPrototypeOf',
    'Object.hasOwn',
    'Object.is',
    'Object.isFrozen',
    'Object.keys',
    'Object.setPrototypeOf',
    'Object.values',
    'Array.from',
    'Array.isArray',
    'Array.of',
    'Promise.all',
    'Promise.allSettled',
    'Promise.any',
    'Promise.race',
    'Promise.reject',
    'Promise.resolve',
    'Number.isFinite',
    'Number.isInteger',
    'Number.isNaN',
    'Number.isSafeInteger',
    'Number.parseFloat',
    'Number.MAX_SAFE_INTEGER',
    'Number.EPSILON',
    'String.fromCharCode',
    'String.fromCodePoint',
    'String.raw',
    'Math.abs',
    'Math.cbrt',
    'Math.ceil',
    'Math.floor',
    'Math.hypot',
    'Math.log2',
    'Math.max',
    'Math.min',
    'Math.pow',
    'Math.random',
    'Math.round',
    'Math.sign',
    'Math.trunc',
    'JSON.parse',
    'JSON.stringify',
    'Date.now',
    'Date.parse',
    'Date.UTC',
    'Symbol.iterator',
    'Symbol.asyncIterator',
    'Symbol.species',
    'Symbol.toStringTag',
    'Symbol.for',
    'Error.captureStackTrace',
    // Prototype methods.
    'Array.prototype.at',
    'Array.prototype.concat',
    'Array.prototype.copyWithin',
    'Array.prototype.entries',
    'Array.prototype.every',
    'Array.prototype.fill',
    'Array.prototype.filter',
    'Array.prototype.find',
    'Array.prototype.findIndex',
    'Array.prototype.findLast',
    'Array.prototype.findLastIndex',
    'Array.prototype.flat',
    'Array.prototype.flatMap',
    'Array.prototype.forEach',
    'Array.prototype.includes',
    'Array.prototype.indexOf',
    'Array.prototype.join',
    'Array.prototype.keys',
    'Array.prototype.lastIndexOf',
    'Array.prototype.map',
    'Array.prototype.pop',
    'Array.prototype.push',
    'Array.prototype.reduce',
    'Array.prototype.reduceRight',
    'Array.prototype.reverse',
    'Array.prototype.shift',
    'Array.prototype.slice',
    'Array.prototype.some',
    'Array.prototype.sort',
    'Array.prototype.splice',
    'Array.prototype.toReversed',
    'Array.prototype.toSorted',
    'Array.prototype.unshift',
    'Array.prototype.values',
    'Array.prototype.with',
    'String.prototype.at',
    'String.prototype.charAt',
    'String.prototype.charCodeAt',
    'String.prototype.codePointAt',
    'String.prototype.endsWith',
    'String.prototype.includes',
    'String.prototype.indexOf',
    'String.prototype.lastIndexOf',
    'String.prototype.localeCompare',
    'String.prototype.match',
    'String.prototype.matchAll',
    'String.prototype.normalize',
    'String.prototype.padEnd',
    'String.prototype.padStart',
    'String.prototype.repeat',
    'String.prototype.replace',
    'String.prototype.replaceAll',
    'String.prototype.search',
    'String.prototype.slice',
    'String.prototype.split',
    'String.prototype.startsWith',
    'String.prototype.substring',
    'String.prototype.toLowerCase',
    'String.prototype.toUpperCase',
    'String.prototype.trim',
    'String.prototype.trimEnd',
    'String.prototype.trimStart',
    'Number.prototype.toFixed',
    'Number.prototype.toPrecision',
    'Number.prototype.toString',
    'Number.prototype.toLocaleString',
    'Promise.prototype.then',
    'Promise.prototype.catch',
    'Promise.prototype.finally',
    'Map.prototype.get',
    'Map.prototype.set',
    'Map.prototype.has',
    'Map.prototype.delete',
    'Map.prototype.clear',
    'Map.prototype.forEach',
    'Map.prototype.keys',
    'Map.prototype.values',
    'Map.prototype.entries',
    'Set.prototype.add',
    'Set.prototype.has',
    'Set.prototype.delete',
    'Set.prototype.clear',
    'Set.prototype.forEach',
    'Set.prototype.values',
    'Object.prototype.hasOwnProperty',
    'Object.prototype.toString',
    'Object.prototype.propertyIsEnumerable',
    'Function.prototype.apply',
    'Function.prototype.bind',
    'Function.prototype.call',
    'RegExp.prototype.exec',
    'RegExp.prototype.test',
    'Date.prototype.getDate',
    'Date.prototype.getDay',
    'Date.prototype.getFullYear',
    'Date.prototype.getMonth',
    'Date.prototype.getTime',
    'Date.prototype.toISOString',
    'Date.prototype.getTimezoneOffset',
    'Date.prototype.setHours',
    'Date.prototype.toLocaleTimeString',
    'Uint8Array.prototype.set',
    'Uint8Array.prototype.subarray',
  ]

  // typeof of the value at a dotted path from the global object.
  function probe(name) {
    try {
      var parts = name.split('.')
      var value = global
      for (var i = 0; i < parts.length; i++) {
        if (value === undefined || value === null) return 'undefined'
        value = value[parts[i]]
      }
      return typeof value
    } catch (error) {
      return 'throws ' + (error && error.name ? error.name : 'a value')
    }
  }

  // Each pattern built with `new RegExp`, so a refusal is a result and not a
  // parse failure of this file.
  var REGEXPS = [
    ['flag g', 'a', 'g', 'aXa'],
    ['flag i', 'a', 'i', 'A'],
    ['flag m', '^b', 'm', 'a\nb'],
    ['flag y', 'a', 'y', 'ba'],
    ['flag u', '\\u{1F600}', 'u', '😀'],
    ['flag s', 'a.b', 's', 'a\nb'],
    ['flag d', 'a', 'd', 'a'],
    ['flag v', '[a]', 'v', 'a'],
    ['named group', '(?<year>\\d{4})', '', 'in 2026'],
    ['lookbehind', '(?<=\\$)\\d+', '', 'cost $42'],
    ['negative lookbehind', '(?<!\\$)\\b\\d+', '', '$4 and 5'],
    ['lookahead', '\\d+(?=%)', '', '50%'],
    ['unicode property', '\\p{L}+', 'u', 'héllo1'],
    ['backreference', '(a)\\1', '', 'aa'],
    ['non-greedy', 'a.*?b', '', 'aXbYb'],
    ['character class escape', '[\\s\\S]{2}', '', 'x\ny'],
  ]

  function regexp(entry) {
    var made
    try {
      made = new RegExp(entry[1], entry[2])
    } catch (error) {
      return 'refused: ' + (error && error.name ? error.name : 'a value')
    }
    try {
      var match = made.exec(entry[3])
      if (match === null) return 'no match'
      var text = match[0]
      if (match.groups) text += ' groups ' + JSON.stringify(match.groups)
      return 'matches ' + JSON.stringify(text) + ' at ' + match.index
    } catch (error) {
      return 'throws ' + (error && error.name ? error.name : 'a value')
    }
  }

  __scenario({
    name: 'facts',
    steps: [
      function (t) {
        var library = {}
        for (var i = 0; i < LIBRARY.length; i++) library[LIBRARY[i]] = probe(LIBRARY[i])
        t.note('library', library)
        var regexps = {}
        for (var j = 0; j < REGEXPS.length; j++) regexps[REGEXPS[j][0]] = regexp(REGEXPS[j])
        t.note('regexp', regexps)
        t.note('semantics', globalThis.__semantics === undefined ? null : globalThis.__semantics)
      },
    ],
  })
})(globalThis)
