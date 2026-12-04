#!/usr/bin/env node
const argv = process.argv.slice(2)
// The banner is a small table: it is printed before the CLI's entry point,
// which loads the bundler and the compiler. Without the built CLI the
// initializer prints it itself.
let bannerShown = false
try {
  bannerShown = require('@wearjs/cli/dist/lead.js').printCreateLead(argv)
} catch {
  bannerShown = false
}
require('../dist/index.js')
  .main(argv, undefined, { bannerShown })
  .then(code => {
    process.exitCode = code
  })
