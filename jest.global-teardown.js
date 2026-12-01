// Removes the temporary directory the setup gave this run, with everything the
// tests left in it.
const fs = require('fs')

module.exports = async () => {
  const dir = process.env.WEAR_JEST_TMPDIR
  if (dir) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
