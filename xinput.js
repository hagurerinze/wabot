// xinput.js: bantuan dasar untuk mengendalikan jendela di X11 + bspwm dari bot
// Dipakai oleh termbot.js (dan nanti claudebot.js).
// Butuh: bspc, xdotool, xprop, xclip, xprintidle
import { execFile, spawn } from 'node:child_process'

const TIMEOUT_MS = Number(process.env.XINPUT_TIMEOUT_MS) || 4000

export class XError extends Error {
  constructor(kind, message) {
    super(message || kind)
    this.kind = kind
  }
}

function xenv() {
  return { ...process.env, DISPLAY: process.env.DISPLAY || ':0' }
}

function sh(cmd, args = []) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: xenv(), timeout: TIMEOUT_MS }, (err, stdout) => {
      if (err) return reject(new XError('x11', `${cmd}: ${err.message}`))
      resolve(String(stdout))
    })
  })
}

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))

// bspc memakai hex (0x02600003), xdotool memakai desimal (39845891)
export const hexToDec = (h) => parseInt(String(h).trim(), 16)
export const decToHex = (n) => '0x' + Number(n).toString(16).padStart(8, '0')

// 'WM_CLASS(STRING) = "xfce4-terminal", "Xfce4-terminal"' -> ['xfce4-terminal', 'xfce4-terminal']
export function parseWmClass(out) {
  const m = String(out).match(/=\s*(.+)$/m)
  if (!m) return []
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1].toLowerCase())
}

export async function classOf(id) {
  try {
    return parseWmClass(await sh('xprop', ['-id', String(id), 'WM_CLASS']))
  } catch {
    return []
  }
}

// ID jendela yang sedang fokus (desimal), 0 kalau tidak ada
export async function focusedId() {
  const n = Number((await sh('xdotool', ['getwindowfocus'])).trim())
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Jendela di desktop yang sedang aktif saja, disaring dengan class (misal 'xfce4-terminal')
export async function windowsOnActiveDesktop(wantClass) {
  const out = await sh('bspc', ['query', '-N', '-d', 'focused', '-n', '.window'])
  const ids = out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(hexToDec)
    .filter(Number.isFinite)
  const found = []
  for (const id of ids) {
    if ((await classOf(id)).includes(wantClass)) found.push(id)
  }
  return found
}

export async function focusWindow(id) {
  await sh('bspc', ['node', decToHex(id), '-f'])
}

// Isi clipboard (bukan primary selection). Catatan: ini menimpa isi clipboard lama.
export function setClipboard(text) {
  return new Promise((resolve, reject) => {
    const p = spawn('xclip', ['-selection', 'clipboard'], { env: xenv(), stdio: ['pipe', 'ignore', 'ignore'] })
    const timer = setTimeout(() => {
      try { p.kill() } catch {}
      reject(new XError('x11', 'xclip: timeout'))
    }, TIMEOUT_MS)
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new XError('x11', 'xclip: ' + e.message))
    })
    // xclip menyalin lalu jalan di latar; kita cukup menunggu proses induknya selesai
    p.on('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new XError('x11', 'xclip: exit ' + code))
    })
    p.stdin.on('error', () => {})
    p.stdin.end(text)
  })
}

export async function sendKeys(...keys) {
  await sh('xdotool', ['key', '--clearmodifiers', ...keys])
}

// Lama sejak input terakhir (ms). Kalau tidak bisa dibaca: Infinity (tidak menghalangi).
export async function idleMs() {
  try {
    const n = Number((await sh('xprintidle')).trim())
    return Number.isFinite(n) ? n : Infinity
  } catch {
    return Infinity
  }
}

// Jalankan program di latar, lepas dari bot
export function launch(cmd, args = []) {
  const p = spawn(cmd, args, { env: xenv(), detached: true, stdio: 'ignore' })
  p.on('error', () => {})
  p.unref()
}
