// cam.js: ambil 1 foto dari webcam laptop lewat ffmpeg (v4l2)
import { spawn } from 'node:child_process'
import { promises as fs, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function cfg() {
  return {
    dir: process.env.CAM_TMP_DIR || path.join(HERE, 'cam-tmp'),
    device: process.env.CAM_DEVICE || '/dev/video0',
    ffmpeg: process.env.CAM_FFMPEG_BIN || 'ffmpeg',
    skip: Math.min(60, Math.max(1, Number(process.env.CAM_SKIP_FRAMES) || 20)),
    timeoutMs: Number(process.env.CAM_TIMEOUT_MS) || 15000,
    cooldownMs: Number(process.env.CAM_COOLDOWN_MS) || 30000,
  }
}

// kind: sibuk | baru | dipakai | tidakada | izin | gagal
export class CamError extends Error {
  constructor(kind, message) {
    super(message)
    this.kind = kind
  }
}

let busy = false
let lastDone = 0

export async function cleanupPhoto(file) {
  try { await fs.unlink(file) } catch {}
}

async function clearOld(dir) {
  let names = []
  try { names = await fs.readdir(dir) } catch {}
  for (const f of names) {
    if (/^cam-\d+\.jpg$/.test(f)) await cleanupPhoto(path.join(dir, f))
  }
}

function runFfmpeg(c, out) {
  return new Promise((resolve, reject) => {
    const args = [
      '-loglevel', 'error', '-y',
      '-f', 'v4l2', '-i', c.device,
      '-vf', `select=eq(n\\,${c.skip})`,
      '-fps_mode', 'passthrough',
      '-frames:v', '1',
      out,
    ]
    const p = spawn(c.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    let timedOut = false
    p.stderr.on('data', (d) => { if (err.length < 2000) err += d })
    const timer = setTimeout(() => { timedOut = true; p.kill('SIGKILL') }, c.timeoutMs)
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(new CamError('gagal', 'ffmpeg tidak bisa dijalankan: ' + e.message))
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) return reject(new CamError('gagal', 'kamera tidak merespons'))
      if (code === 0) return resolve()
      if (/busy/i.test(err)) return reject(new CamError('dipakai', 'kamera sedang dipakai aplikasi lain'))
      if (/permission denied/i.test(err)) return reject(new CamError('izin', 'tidak ada izin ke kamera'))
      reject(new CamError('gagal', 'ffmpeg gagal: ' + (err.trim().split('\n').pop() || 'kode ' + code)))
    })
  })
}

export async function takePhoto() {
  const c = cfg()
  if (busy) throw new CamError('sibuk', 'jepretan lain masih berjalan')
  if (Date.now() - lastDone < c.cooldownMs) throw new CamError('baru', 'baru saja dipakai')
  busy = true
  const t0 = Date.now()
  let file = ''
  try {
    if (!existsSync(c.device)) throw new CamError('tidakada', 'kamera tidak ditemukan: ' + c.device)
    await fs.mkdir(c.dir, { recursive: true, mode: 0o700 })
    await clearOld(c.dir)
    file = path.join(c.dir, `cam-${t0}.jpg`)
    await runFfmpeg(c, file)
    const st = await fs.stat(file).catch(() => null)
    if (!st || st.size < 1000) throw new CamError('gagal', 'foto kosong')
    lastDone = Date.now()
    return { file, bytes: st.size, ms: Date.now() - t0 }
  } catch (e) {
    if (file) await cleanupPhoto(file)
    throw e
  } finally {
    busy = false
  }
}
