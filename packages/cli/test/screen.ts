/**
 * The screen a terminal shows for the output of the questions: the frames are
 * redrawn in place with "cursor up", "erase down" and "erase line", which this
 * applies, and every other escape sequence (colours, the cursor's visibility)
 * is dropped. Enough for the specs to compare what is on the screen.
 */
export class Screen {
  private readonly lines: string[] = ['']
  private row = 0
  private col = 0
  /** Everything written, escape sequences included. */
  raw = ''

  write = (text: string): void => {
    this.raw += text
    const esc = String.fromCharCode(27)
    for (let at = 0; at < text.length; at += 1) {
      const char = text[at]
      if (char === esc && text[at + 1] === '[') {
        const match = /^\[(\??)([0-9;]*)([A-Za-z])/.exec(text.slice(at + 1))
        if (!match) throw new Error(`unknown escape sequence at ${JSON.stringify(text.slice(at))}`)
        at += match[0].length
        const count = match[2] === '' ? 1 : Number(match[2])
        if (match[1] === '?') continue
        if (match[3] === 'A') this.row = Math.max(0, this.row - count)
        else if (match[3] === 'J') {
          this.lines[this.row] = this.lines[this.row].slice(0, this.col)
          this.lines.length = this.row + 1
        } else if (match[3] === 'K') this.lines[this.row] = ''
        else if (match[3] !== 'm') throw new Error(`unexpected escape sequence ${match[0]}`)
        continue
      }
      if (char === '\r') {
        this.col = 0
      } else if (char === '\n') {
        this.row += 1
        this.col = 0
        while (this.lines.length <= this.row) this.lines.push('')
      } else {
        const line = this.lines[this.row].padEnd(this.col)
        this.lines[this.row] = line.slice(0, this.col) + char + line.slice(this.col + 1)
        this.col += 1
      }
    }
  }

  /** The lines on the screen, without the empty line the cursor is on at the end. */
  text(): string[] {
    const lines = this.lines.map(line => line.replace(/ +$/, ''))
    return lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines
  }
}
