const TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (ISO 3309), the checksum used by both PNG chunks and zip entries. */
export const crc32 = (data: Uint8Array): number => {
  let c = 0xffffffff
  for (const byte of data) {
    c = (TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}
