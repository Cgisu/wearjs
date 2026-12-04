#!/usr/bin/env node
// The banner or the name tile comes first: the entry point loads the bundler
// and the compiler.
require('../dist/lead.js').printLead(process.argv.slice(2))
const cli = require('../dist/index.js')
cli.main(process.argv).catch(error => {
  cli.reportFailure(process.argv.slice(2), error)
  process.exit(1)
})
