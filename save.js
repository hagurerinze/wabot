// save.js: !save txt|md <teks> menyimpan teks ke folder saved/ (khusus owner)
import { mkdir, writeFile, readdir, stat } from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import { denyNotOwner } from './ownerguard.js'
import { execFile } from 'child_process'
import { launch } from './xinput.js'

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'saved')

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// flag 'wx' = gagal kalau file sudah ada, lalu coba nama -2, -3, dst
async function writeNew(base, ext, data) {
  await mkdir(DIR, { recursive: true })
  for (let i = 1; i <= 100; i++) {
    const name = i === 1 ? `${base}.${ext}` : `${base}-${i}.${ext}`
    try {
      await writeFile(path.join(DIR, name), data, { flag: 'wx' })
      return name
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  throw new Error('terlalu banyak file dengan nama sama')
}

// pertanyaan "dibuka?" yang belum dijawab, per chat dan per orang
const pending = new Map()
const WAIT_MS = 60000
const LATE_MS = 600000 // sampai 10 menit, jawaban telat masih dikasih tahu
const ASK = 'cat / batcat / nano / mousepad / engga'
// cat dan batcat: terminal ditahan sampai Enter supaya isinya sempat dibaca
const HOLD = '"$@"; printf "\\n[Enter buat tutup]"; read -r _'
const hasCmd = (c) => new Promise((res) => execFile('sh', ['-c', 'command -v "$1"', 'sh', c], (e) => res(!e)))

async function openFile(app, file, reply) {
  const inTerm = (run) => ['x-terminal-emulator', ['-e', ...run]]
  const [cmd, args] = {
    mousepad: ['mousepad', [file]],
    nano: inTerm(['nano', file]),
    cat: inTerm(['sh', '-c', HOLD, 'sh', 'cat', file]),
    batcat: inTerm(['sh', '-c', HOLD, 'sh', 'batcat', '--paging=never', file])
  }[app]
  if (!(await hasCmd(cmd)) || !(await hasCmd(app))) {
    await reply(`${app} nggak ketemu di laptop ini.`)
    return
  }
  launch(cmd, args)
  await reply(`Dibuka pakai ${app}.`)
}

// cari di saved/: tanpa nama = file paling baru; nama boleh dengan atau tanpa ekstensi
async function findFile(want) {
  const names = await readdir(DIR).catch(() => [])
  const q = want.toLowerCase()
  let best = null
  for (const n of names) {
    const low = n.toLowerCase()
    if (q && low !== q && low.slice(0, low.lastIndexOf('.')) !== q) continue
    const t = (await stat(path.join(DIR, n))).mtimeMs
    if (!best || t > best.t) best = { name: n, t }
  }
  return best?.name
}

// true = pesan ini sudah ditangani di sini
export async function handleSave(c) {
  if (process.env.SAVE !== 'on') return false
  const { m, text, jid, sender, isOwner, owner, reply, allow, normalize, isMentioned, isReplyToBot, me } = c

  let said = text.replace(/^!ai\s+/, '')
  // buang tag bot sendiri di awal atau di akhir
  for (const id of me) {
    const num = id.split('@')[0].split(':')[0]
    said = said.replace(new RegExp(`^\\s*@${num}\\s*`), '').replace(new RegExp(`\\s*@${num}\\s*$`), '')
  }
  const key = `${jid}|${sender}`
  const wait = pending.get(key)
  if (wait) {
    const ans = said.trim().toLowerCase()
    const isApp = /^(cat|batcat|nano|mousepad)$/.test(ans)
    if (Date.now() > wait.until) {
      const late = isApp && Date.now() < wait.until + LATE_MS
      pending.delete(key)
      if (late) {
        await reply('Udah lewat 1 menit. Ketik !open buat buka file terakhir.')
        return true
      }
    } else if (isApp) {
      pending.delete(key)
      await openFile(ans, wait.file, reply)
      return true
    } else if (/^(engga|enggak|nggak|ngga|gak|ga|tidak)$/.test(ans)) {
      pending.delete(key)
      await reply('Oke.')
      return true
    }
  }
  const open = said.match(/^\s*!open(?:\s+|$)/i)
  const hit = open || said.match(/^\s*(!?)save(?:\s+|$)/i)
  if (!hit) return false
  const bang = Boolean(open) || hit[1] === '!'
  if (!bang && !isMentioned) return false

  const ownerHere =
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  // di grup wajib tag bot atau reply pesan bot
  if (jid.endsWith('@g.us') && !isMentioned && !isReplyToBot) return true
  if (!ownerHere) {
    await denyNotOwner({ sender, reply, allow })
    return true
  }

  if (open) {
    const want = said.slice(open[0].length).trim()
    const name = await findFile(want)
    if (!name) {
      await reply(want ? 'File itu nggak ada di saved/.' : 'Belum ada file di saved/.')
      return true
    }
    pending.set(key, { file: path.join(DIR, name), until: Date.now() + WAIT_MS })
    await reply(`saved/${name}\nPakai apa? ${ASK}`)
    return true
  }

  const ctx = m.message.extendedTextMessage?.contextInfo
  if (m.message.imageMessage || ctx?.quotedMessage) {
    await reply('Simpan gambar atau pesan yang di-reply belum bisa.')
    return true
  }

  let body = said.slice(hit[0].length)
  let ext = 'txt'
  const fmt = body.match(/^(txt|md)(?:\s+|$)/i)
  if (fmt) {
    ext = fmt[1].toLowerCase()
    body = body.slice(fmt[0].length)
  }
  if (!body.trim()) {
    await reply('Isinya mana? Contoh: !save md halo')
    return true
  }
  try {
    const name = await writeNew(stamp(), ext, body + '\n')
    console.log('save: tersimpan', ext)
    pending.set(key, { file: path.join(DIR, name), until: Date.now() + WAIT_MS })
    await reply(`Kesimpen: saved/${name}\nDibuka? ${ASK}`)
  } catch (e) {
    console.error('save:', e.message)
    await reply('Gagal nyimpan file.')
  }
  return true
}
