import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"

const DIST_DIR = path.resolve(process.cwd(), "dist")
const COMPRESSIBLE_EXT = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".xml",
  ".txt",
  ".webmanifest",
])
const MIN_BYTES = 256

let filesCompressed = 0
let rawTotal = 0
let brTotal = 0
let gzTotal = 0

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full)
      continue
    }
    const ext = path.extname(entry.name).toLowerCase()
    if (!COMPRESSIBLE_EXT.has(ext)) continue
    const data = fs.readFileSync(full)
    if (data.byteLength < MIN_BYTES) continue

    const br = zlib.brotliCompressSync(data, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 10,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      },
    })
    const gz = zlib.gzipSync(data, { level: 9 })

    if (br.byteLength < data.byteLength) {
      fs.writeFileSync(`${full}.br`, br)
      brTotal += br.byteLength
    } else {
      brTotal += data.byteLength
    }
    if (gz.byteLength < data.byteLength) {
      fs.writeFileSync(`${full}.gz`, gz)
      gzTotal += gz.byteLength
    } else {
      gzTotal += data.byteLength
    }

    rawTotal += data.byteLength
    filesCompressed += 1
  }
}

if (!fs.existsSync(DIST_DIR)) {
  console.log("[precompress] dist/ not found; skipping.")
  process.exit(0)
}

walk(DIST_DIR)
const brPct = rawTotal > 0 ? ((1 - brTotal / rawTotal) * 100).toFixed(1) : "0.0"
const gzPct = rawTotal > 0 ? ((1 - gzTotal / rawTotal) * 100).toFixed(1) : "0.0"
console.log(
  `[precompress] ${filesCompressed} static files | raw ${(rawTotal / 1024).toFixed(1)} KB | gzip ${(gzTotal / 1024).toFixed(1)} KB (-${gzPct}%) | brotli ${(brTotal / 1024).toFixed(1)} KB (-${brPct}%)`
)
