// dl.js: unduh audio m4a dari YouTube / YT Music lewat yt-dlp
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WORK_DIR = path.join(HERE, 'downloads')
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'])
const ID_RE = /^[A-Za-z0-9_-]{11}$/
const MIN_FREE = 3 * 1024 * 1024 * 1024

export class DlError extends Error {
  constructor(code, detail = '') {
    super(code + (detail ? ': ' + detail : ''))
    this.code = code
  }
}

const saveDir = () => process.env.DL_SAVE_DIR || path.join(os.homedir(), 'Music', 'Yuri')
const extraArgs = () => (process.env.YTDLP_EXTRA || '').split(/\s+/).filter(Boolean)
const ytUrl = (id) => 'https://www.youtube.com/watch?v=' + id

// hanya ID 11 karakter yang diteruskan; URL dibangun ulang dari ID itu
export function parseYoutubeUrl(raw) {
  let u
  try {
    u = new URL(String(raw).trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || HOSTS.has(u.hostname) === false) return null
  const seg = u.pathname.split('/').filter(Boolean)
  let id = ''
  if (u.hostname === 'youtu.be') id = seg[0] || ''
  else if (seg.length === 1 && seg[0] === 'watch') id = u.searchParams.get('v') || ''
  else if (seg.length === 2 && seg[0] === 'shorts') id = seg[1]
  if (ID_RE.test(id) === false) return null
  return { id, url: ytUrl(id) }
}

function checkDisk(dir) {
  fs.mkdirSync(dir, { recursive: true })
  const s = fs.statfsSync(dir)
  if (s.bavail * s.bsize < MIN_FREE) throw new DlError('DISK_LOW')
}

// bersihkan sisa unduhan di folder kerja yang lebih dari 1 jam
function sweep() {
  try {
    const limit = Date.now() - 3600 * 1000
    for (const f of fs.readdirSync(WORK_DIR)) {
      if (/^[A-Za-z0-9_-]{11}\./.test(f) === false) continue
      const p = path.join(WORK_DIR, f)
      try {
        const st = fs.statSync(p)
        if (st.isFile() && st.mtimeMs < limit) fs.unlinkSync(p)
      } catch {}
    }
  } catch {}
}

function run(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(process.env.YTDLP_BIN || 'yt-dlp', args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, killSignal: 'SIGKILL' }, (err, stdout, stderr) => {
      if (err) return reject(new DlError(err.killed ? 'TIMEOUT' : 'FAILED', String(stderr || err.message).slice(0, 300)))
      resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

export async function probe(id) {
  if (ID_RE.test(id) === false) throw new DlError('BAD_URL')
  const { stdout } = await run(
    [...extraArgs(), '--no-playlist', '--skip-download', '--print', 'duration', '--print', 'is_live', '--print', 'title', ytUrl(id)],
    45000
  )
  const [d, live, title] = stdout.split('\n').map((s) => s.trim())
  return { duration: Number(d) || 0, live: live === 'True', title: title || id }
}

export async function fetchAudio(id, { maxSeconds = 600, maxBytes = 15 * 1024 * 1024 } = {}) {
  if (ID_RE.test(id) === false) throw new DlError('BAD_URL')
  checkDisk(WORK_DIR)
  const info = await probe(id)
  if (info.live) throw new DlError('LIVE')
  if (info.duration <= 0) throw new DlError('FAILED', 'durasi tidak diketahui')
  if (info.duration > maxSeconds) throw new DlError('TOO_LONG', String(info.duration))
  sweep()
  const { stdout } = await run(
    [
      ...extraArgs(), '--no-playlist', '--no-progress', '--no-simulate',
      '--max-filesize', String(maxBytes), '-f', 'bestaudio[ext=m4a]',
      '-o', path.join(WORK_DIR, '%(id)s.%(ext)s'), '--print', 'after_move:filepath', ytUrl(id),
    ],
    240000
  )
  const lines = stdout.split('\n').map((s) => s.trim()).filter(Boolean)
  const file = lines[lines.length - 1] || ''
  const inside = path.resolve(file).startsWith(WORK_DIR + path.sep)
  if (file.endsWith('.m4a') === false || inside === false || fs.existsSync(file) === false) throw new DlError('NOFILE')
  const size = fs.statSync(file).size
  if (size > maxBytes) {
    fs.unlinkSync(file)
    throw new DlError('TOO_BIG', String(size))
  }
  return { file, id, title: info.title, duration: info.duration, size }
}

export function safeName(title, id) {
  const base = String(title || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, 100)
    .trim()
  return (base || 'audio') + ' [' + id + ']'
}

export function saveToLaptop(file, title, id) {
  checkDisk(saveDir())
  const dest = path.join(saveDir(), safeName(title, id) + '.m4a')
  try {
    fs.renameSync(file, dest)
  } catch {
    fs.copyFileSync(file, dest)
    fs.unlinkSync(file)
  }
  return dest
}

export function cleanup(file) {
  try {
    if (file && path.resolve(file).startsWith(WORK_DIR + path.sep)) fs.unlinkSync(file)
  } catch {}
}

// satu unduhan berjalan, maksimal 3 menunggu
const queue = []
let active = false
export function enqueue(job) {
  return new Promise((resolve, reject) => {
    if (queue.length >= 3) return reject(new DlError('QUEUE_FULL'))
    queue.push({ job, resolve, reject })
    pump()
  })
}
async function pump() {
  if (active) return
  const next = queue.shift()
  if (next === undefined) return
  active = true
  try {
    next.resolve(await next.job())
  } catch (e) {
    next.reject(e)
  } finally {
    active = false
    pump()
  }
}
