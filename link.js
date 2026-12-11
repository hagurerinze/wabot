// link.js: tautkan nomor bot ke WhatsApp, pilih QR atau kode pairing.
// Pakai:  node --env-file=.env link.js          (ditanya: kode atau QR)
//         node --env-file=.env link.js code     (langsung kode pairing)
//         node --env-file=.env link.js qr       (langsung QR)
// Hasilnya ada di folder baru (default: auth-new). Folder auth yang dipakai bot TIDAK disentuh.
// Satu percobaan = satu kode / satu rangkaian QR. Kalau koneksi putus sebelum selesai,
// berhenti dan jalankan ulang (tidak minta kode baru diam-diam, supaya kode di HP tidak basi).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const DIR = process.env.LINK_DIR || 'auth-new'
const TIMEOUT_MS = Number(process.env.LINK_TIMEOUT_MS) || 300000
const QR_PNG = path.join(os.tmpdir(), 'link-qr.png')
const MAX_RESTARTS = 3

// "Sudah tertaut" = server sudah menyelesaikan pairing (creds.account terisi).
// Jangan memakai creds.registered: Baileys hanya mengisinya di mode kode pairing, tidak di mode QR.
export function isLinked(creds) {
  return Boolean(creds && creds.account)
}

export function cleanPhone(v) {
  const d = String(v || '').replace(/\D/g, '')
  return d.length >= 8 && d.length <= 15 ? d : ''
}

export function reasonText(code, DR = {}) {
  if (code === DR.loggedOut) return 'ditolak / logout (401)'
  if (code === DR.timedOut) return 'waktu habis atau tidak ada jaringan ke WhatsApp (408); QR/kode mungkin tidak dipakai tepat waktu'
  if (code === DR.connectionClosed) return 'sambungan ditutup (428)'
  if (code === 405) return 'ditolak server (405): coba perbarui Baileys atau tunggu beberapa saat'
  return 'koneksi putus (kode ' + code + ')'
}

// Siapkan folder sesi baru. Menolak kalau itu folder auth bot, atau sudah berisi sesi yang terhubung.
export function prepareDir(dir, log = console.log) {
  if (path.resolve(dir) === path.resolve('auth')) {
    throw new Error('Jangan pakai folder "auth" (itu sesi yang dipakai bot). Pakai nama lain, misalnya auth-new.')
  }
  if (!fs.existsSync(dir)) return
  let linked = false
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dir, 'creds.json'), 'utf8'))
    linked = c.registered === true || isLinked(c)
  } catch {}
  if (linked) {
    throw new Error(`Folder ${dir} sudah berisi sesi yang terhubung. Pindahkan dulu (mv ${dir} ${dir}.lama) atau pakai LINK_DIR=nama-lain.`)
  }
  const old = `${dir}.gagal-${Date.now()}`
  fs.renameSync(dir, old)
  log(`Sisa percobaan lama dipindah ke ${old} (isinya kunci sesi, hapus kalau sudah tidak perlu).`)
}

// Inti alur. Semua yang berhubungan dengan Baileys dioper lewat deps supaya bisa diuji.
export async function runLink(deps, { mode, phone, dir, timeoutMs = TIMEOUT_MS, maxRestarts = MAX_RESTARTS }) {
  const { makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason: DR } = deps
  const { makeLogger, showQR, showCode, log, sleep } = deps
  const { version } = await fetchLatestBaileysVersion()

  return new Promise((resolve) => {
    let finished = false
    let restarts = 0
    let codeAsked = false
    let qrSeen = 0
    let current = null

    const timer = setTimeout(() => done({ ok: false, reason: 'waktu habis (' + Math.round(timeoutMs / 1000) + ' detik)' }), timeoutMs)

    function done(res) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      try { current && current.end && current.end(undefined) } catch {}
      resolve({ ...res, qrSeen })
    }

    async function connect() {
      const { state, saveCreds } = await useMultiFileAuthState(dir)
      const sock = makeWASocket({ version, auth: state, logger: makeLogger() })
      current = sock
      sock.ev.on('creds.update', saveCreds)

      sock.ev.on('connection.update', async (u) => {
        if (finished || sock !== current) return
        const { connection, lastDisconnect, qr } = u

        if (qr && !isLinked(state.creds)) {
          if (mode === 'qr') {
            qrSeen++
            showQR(qr, qrSeen)
          } else if (!codeAsked) {
            codeAsked = true // satu percobaan = satu kode
            try {
              showCode(await sock.requestPairingCode(phone))
            } catch (e) {
              done({ ok: false, reason: 'gagal meminta kode pairing: ' + e.message })
            }
          }
        }

        if (connection === 'open') {
          if (!isLinked(state.creds)) return
          await sleep(1500) // beri waktu untuk menyimpan kunci
          try { await saveCreds() } catch {}
          done({ ok: true })
          return
        }

        if (connection === 'close') {
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
            ? lastDisconnect.error.output.statusCode
            : undefined
          if (code === DR.restartRequired && restarts < maxRestarts) {
            restarts++
            log('Restart normal setelah pairing (515), menyambung lagi...')
            connect().catch((e) => done({ ok: false, reason: e.message }))
            return
          }
          const msg = lastDisconnect && lastDisconnect.error && lastDisconnect.error.message
          done({ ok: false, reason: reasonText(code, DR) + (msg ? ' | ' + msg : '') })
        }
      })
    }

    connect().catch((e) => done({ ok: false, reason: e.message }))
  })
}

function qrencodeAvailable() {
  const r = spawnSync('qrencode', ['-V'], { stdio: 'ignore' })
  return !r.error
}

export function renderQR(qr, n) {
  const r = spawnSync('qrencode', ['-t', 'ANSIUTF8', '-m', '1'], { input: qr, encoding: 'utf8' })
  const art = r.status === 0 ? r.stdout : ''
  const lines = art ? art.split('\n').length : 0
  const rows = process.stdout.rows || 0
  process.stdout.write('\x1b[2J\x1b[H')
  if (art) process.stdout.write(art)
  // teks di bawah QR supaya selalu kelihatan walau terminalnya pendek
  console.log(`QR ke-${n} (${new Date().toLocaleTimeString('id-ID')}). Pindai dari HP: WhatsApp > Perangkat tertaut > Tautkan perangkat.`)
  console.log('QR berganti sendiri tiap +-20 detik; pindai yang terbaru.')
  if (rows && lines && rows < lines + 3) {
    console.log(`PERINGATAN: terminal hanya ${rows} baris, QR butuh sekitar ${lines + 3}. Perbesar jendela atau perkecil font (Ctrl + minus) sampai QR terlihat utuh.`)
  }
  const g = spawnSync('qrencode', ['-t', 'PNG', '-o', QR_PNG, '-s', '8', '-m', '3'], { input: qr })
  if (g.status === 0) {
    try { fs.chmodSync(QR_PNG, 0o600) } catch {}
    console.log('Kalau QR di terminal tidak terbaca: buka gambar dengan  feh --reload 1 ' + QR_PNG)
  }
}

function renderCode(code) {
  const c = String(code)
  const shown = c.length === 8 ? c.slice(0, 4) + '-' + c.slice(4) : c
  console.log('\nKode pairing: ' + shown)
  console.log('Di HP: WhatsApp > Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon > masukkan kode.')
  console.log('Masukkan sekarang. Kode ini hanya satu percobaan.\n')
}

async function askMode() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log('Pilih cara menautkan:')
    console.log('  1) Kode pairing (ketik kode di HP)')
    console.log('  2) QR (pindai dari HP)')
    const a = (await rl.question('Pilihan [1/2]: ')).trim()
    return a === '2' || a.toLowerCase() === 'qr' ? 'qr' : a === '1' || a.toLowerCase() === 'code' ? 'code' : ''
  } finally {
    rl.close()
  }
}

async function main() {
  process.on('unhandledRejection', (e) => console.log('Error (diabaikan):', e && e.message ? e.message : e))

  let mode = String(process.argv[2] || '').toLowerCase()
  if (mode !== 'qr' && mode !== 'code') {
    if (!process.stdin.isTTY) {
      console.log('Jalankan dari terminal: node --env-file=.env link.js [qr|code]')
      process.exit(2)
    }
    mode = await askMode()
  }
  if (mode !== 'qr' && mode !== 'code') {
    console.log('Pilihan tidak dikenal. Jalankan lagi dan pilih 1 atau 2.')
    process.exit(2)
  }

  let phone = ''
  if (mode === 'code') {
    phone = cleanPhone(process.env.BOT_NUMBER)
    if (!phone) {
      console.log('BOT_NUMBER di .env kosong atau tidak valid (harus angka, pakai kode negara, tanpa +).')
      console.log('Jalankan dengan: node --env-file=.env link.js code')
      process.exit(2)
    }
  } else if (!qrencodeAvailable()) {
    console.log('Mode QR butuh qrencode:  sudo apt install qrencode')
    console.log('Atau pakai mode kode:    node --env-file=.env link.js code')
    process.exit(2)
  }

  try {
    prepareDir(DIR)
  } catch (e) {
    console.log(e.message)
    process.exit(2)
  }

  const baileys = await import('@whiskeysockets/baileys')
  const pino = (await import('pino')).default
  const deps = {
    makeWASocket: baileys.default,
    useMultiFileAuthState: baileys.useMultiFileAuthState,
    fetchLatestBaileysVersion: baileys.fetchLatestBaileysVersion,
    DisconnectReason: baileys.DisconnectReason,
    makeLogger: () => pino({ level: process.env.LINK_DEBUG ? 'debug' : 'silent' }),
    showQR: renderQR,
    showCode: renderCode,
    log: console.log,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }

  console.log(`Mode: ${mode === 'qr' ? 'QR' : 'kode pairing'} | folder sesi baru: ${DIR}`)
  console.log('Menyambung ke WhatsApp...')
  const res = await runLink(deps, { mode, phone, dir: DIR })

  if (res.ok) {
    const d = new Date().toISOString().slice(0, 10)
    console.log('\nBERHASIL. Sesi baru ada di ' + DIR + '/')
    console.log('Langkah berikutnya (matikan botnya dulu, sesi lama jangan dihapus dulu):')
    console.log(`  mv auth auth.lama-${d}`)
    console.log(`  mv ${DIR} auth`)
    console.log('  lalu nyalakan lagi botnya.')
    console.log('Kalau ini cuma uji: hapus perangkat tertaut ini di HP (WhatsApp > Perangkat tertaut), lalu rm -rf ' + DIR)
    try { fs.rmSync(QR_PNG, { force: true }) } catch {}
    process.exit(0)
  }
  console.log('\nGAGAL: ' + res.reason)
  if (mode === 'qr') console.log('QR ditampilkan ' + (res.qrSeen || 0) + ' kali' + (res.qrSeen ? ' (tidak ada yang berhasil dipindai).' : ': sambungan ke WhatsApp belum sempat memberi QR.'))
  console.log('Isi ' + DIR + '/ adalah sisa percobaan; akan dipindah otomatis saat dijalankan lagi.')
  console.log('Coba cara lain: node --env-file=.env link.js ' + (mode === 'qr' ? 'code' : 'qr'))
  console.log('Untuk melihat log detail: LINK_DEBUG=1 node --env-file=.env link.js ' + mode)
  try { fs.rmSync(QR_PNG, { force: true }) } catch {}
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.log('Error:', e && e.message ? e.message : e)
    process.exit(1)
  })
}
