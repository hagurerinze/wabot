// shot.js: screenshot halaman web lewat Firefox headless (satu per satu)
import { spawn } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import dns from 'node:dns/promises'
import net from 'node:net'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MAX_QUEUE = 3
const MAX_BYTES = 8 * 1024 * 1024

// pesan ShotError aman ditampilkan ke pengguna
export class ShotError extends Error {}

function cfg() {
  return {
    bin: process.env.SHOT_BIN || 'firefox-esr',
    profile: process.env.SHOT_PROFILE || path.join(HERE, 'shot-profile'),
    dir: process.env.SHOT_DIR || path.join(HERE, 'shot-tmp'),
    timeoutMs: Number(process.env.SHOT_TIMEOUT_MS) || 90000,
    minAvailMb: Number(process.env.SHOT_MIN_AVAIL_MB) || 250,
    width: 1280,
    height: 800,
  }
}

const PREFS =
  [
    'user_pref("browser.cache.disk.enable", false);',
    'user_pref("toolkit.telemetry.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("dom.webnotifications.enabled", false);',
    'user_pref("media.autoplay.default", 5);',
  ].join('\n') + '\n'

function isPrivateV4(ip) {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = p
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

function isPrivateV6(ip) {
  const x = ip.toLowerCase()
  if (x === '::' || x === '::1') return true
  const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) return isPrivateV4(mapped[1])
  if (x.startsWith('::ffff:')) return true
  return /^f[cd]/.test(x) || /^fe[89a-f]/.test(x) || x.startsWith('ff') || x.startsWith('64:ff9b:') || x.startsWith('2001:db8')
}

async function checkUrl(text) {
  const raw = String(text || '').trim()
  if (!raw || raw.length > 2000) throw new ShotError('Link tidak valid.')
  let u
  try {
    u = new URL(raw)
  } catch {
    throw new ShotError('Link tidak valid.')
  }
  if (u.protocol !== 'https:') throw new ShotError('Hanya link https yang boleh.')
  if (u.username || u.password) throw new ShotError('Link yang memuat nama pengguna atau sandi tidak boleh.')
  if (u.port && u.port !== '443') throw new ShotError('Port selain 443 tidak boleh.')
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (net.isIP(host)) throw new ShotError('Alamat IP langsung tidak boleh, pakai nama situs.')
  if (host === 'localhost' || !host.includes('.') || /\.(local|localhost|internal|lan|home|localdomain)$/.test(host)) {
    throw new ShotError('Alamat lokal tidak boleh.')
  }
  let addrs
  try {
    addrs = await dns.lookup(host, { all: true })
  } catch {
    throw new ShotError('Situsnya tidak ditemukan (DNS gagal).')
  }
  if (!addrs.length || addrs.some((a) => (a.family === 6 ? isPrivateV6(a.address) : isPrivateV4(a.address)))) {
    throw new ShotError('Alamat tujuan tidak diizinkan.')
  }
  return u
}

async function checkMemory(minMb) {
  try {
    const t = await fsp.readFile('/proc/meminfo', 'utf8')
    const m = t.match(/^MemAvailable:\s+(\d+) kB/m)
    if (m && Number(m[1]) / 1024 < minMb) throw new ShotError('RAM lagi tipis, coba lagi nanti.')
  } catch (e) {
    if (e instanceof ShotError) throw e
  }
}

// buang screenshot sisa yang lebih tua dari 10 menit
async function sweep(dir) {
  try {
    const now = Date.now()
    for (const f of await fsp.readdir(dir)) {
      if (!/^shot-[0-9a-f]+\.png$/.test(f)) continue
      const p = path.join(dir, f)
      const st = await fsp.stat(p)
      if (now - st.mtimeMs > 10 * 60 * 1000) await fsp.unlink(p)
    }
  } catch {}
}

function runFirefox(c, out, href) {
  const args = ['--headless', '--no-remote', '--profile', c.profile, '--screenshot', out, `--window-size=${c.width},${c.height}`, href]
  return new Promise((resolve, reject) => {
    let done = false
    const child = spawn(c.bin, args, { stdio: 'ignore', detached: true })
    const killGroup = () => {
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    }
    const finish = (err) => {
      if (done) return
      done = true
      clearTimeout(timer)
      killGroup()
      if (err) reject(err)
      else resolve()
    }
    const timer = setTimeout(() => finish(new ShotError('Halamannya terlalu lama dimuat (lewat batas waktu).')), c.timeoutMs)
    child.on('error', (e) => finish(new Error(`Firefox tidak bisa dijalankan (${c.bin}): ${e.message}`)))
    child.on('close', (code) => finish(code === 0 ? null : new Error(`Firefox keluar dengan kode ${code}`)))
  })
}

async function doShot(u) {
  const c = cfg()
  await fsp.mkdir(c.dir, { recursive: true })
  await fsp.mkdir(c.profile, { recursive: true })
  await fsp.writeFile(path.join(c.profile, 'user.js'), PREFS)
  await sweep(c.dir)
  await checkMemory(c.minAvailMb)
  const out = path.join(c.dir, `shot-${crypto.randomBytes(6).toString('hex')}.png`)
  try {
    await runFirefox(c, out, u.href)
    const st = await fsp.stat(out).catch(() => null)
    if (!st || !st.size) throw new ShotError('Screenshot gagal dibuat.')
    if (st.size > MAX_BYTES) throw new ShotError('Hasil screenshot terlalu besar.')
    return { file: out, bytes: st.size, host: u.hostname, url: u.href }
  } catch (e) {
    await fsp.unlink(out).catch(() => {})
    throw e
  }
}

let chain = Promise.resolve()
let waiting = 0

export async function screenshot(urlText) {
  const u = await checkUrl(urlText)
  if (waiting >= MAX_QUEUE) throw new ShotError('Antrean screenshot penuh, coba lagi sebentar.')
  waiting += 1
  const p = chain.then(() => doShot(u))
  chain = p.catch(() => {})
  try {
    return await p
  } finally {
    waiting -= 1
  }
}

// panggil setelah file terkirim
export async function cleanupShot(file) {
  if (file && /shot-[0-9a-f]+\.png$/.test(String(file))) await fsp.unlink(file).catch(() => {})
}
