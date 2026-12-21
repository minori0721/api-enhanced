const zlib = require('zlib')
const { decompress: fzstdDecompress } = require('fzstd')

// Node 22.15+ 自带 zstd。更早的版本（CI 含 18）用 fzstd 解压，压缩则退回到
// raw block 帧：内容原样存储，任何 zstd 解码器都能读，只是没有压缩率。
const hasNative = typeof zlib.zstdCompressSync === 'function'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const WINDOW_DESCRIPTOR = 0x50 // windowLog 20
const BLOCK_MAX = 0x20000 // zstd 单块上限 128 KiB

const compressRawFrame = (input) => {
  const parts = [MAGIC, Buffer.from([0x00, WINDOW_DESCRIPTOR])]
  let offset = 0
  do {
    const block = input.subarray(offset, offset + BLOCK_MAX)
    const last = offset + BLOCK_MAX >= input.length
    const header = Buffer.alloc(3)
    header.writeUIntLE((block.length << 3) | (last ? 1 : 0), 0, 3)
    parts.push(header, block)
    offset += BLOCK_MAX
  } while (offset < input.length)
  return Buffer.concat(parts)
}

const compress = (input) => {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)
  return hasNative ? zlib.zstdCompressSync(buf) : compressRawFrame(buf)
}

const decodeFrame = (buf) =>
  hasNative ? zlib.zstdDecompressSync(buf) : Buffer.from(fzstdDecompress(buf))

// Streaming frames here have no content size, dictionary or checksum. Only
// append a terminator at a block boundary, never inside a truncated payload.
function endsAfterFlushedBlock(buf) {
  if (!buf.subarray(0, 4).equals(MAGIC) || buf[4] !== 0) return false
  let offset = 6 // magic, descriptor, window
  while (offset + 3 <= buf.length) {
    const header = buf.readUIntLE(offset, 3)
    const type = (header >> 1) & 3
    if (header & 1 || type === 3) return false
    offset += 3 + (type === 1 ? 1 : header >> 3)
    if (offset === buf.length) return true
  }
  return false
}

const decompress = (input) => {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input)
  try {
    return decodeFrame(buf)
  } catch (error) {
    // Some streaming responses flush complete blocks without ending the frame.
    // Retry with a final empty block, keeping strict EOF checks on both decoders.
    if (
      error.code !== (hasNative ? 'Z_BUF_ERROR' : 5) ||
      !endsAfterFlushedBlock(buf)
    )
      throw error
    return decodeFrame(Buffer.concat([buf, Buffer.from([1, 0, 0])]))
  }
}

module.exports = {
  compress,
  decompress,
}
