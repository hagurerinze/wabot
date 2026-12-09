// termbot.js: perintah !term <teks> (owner saja)
// Teks diketik ke xfce4-terminal di desktop aktif (tab baru, atau jendela baru kalau
// belum ada terminal), TANPA Enter. Yuri bertanya "udh yakin?". Enter hanya ditekan
// kalau owner membalas "iya" atau semacamnya. Selain itu: batal.
// Aktif jika TERMCTL=on (jangan pakai nama TERM, itu variabel bawaan shell).
import { denyNotOwner } from './ownerguard.js'
import {
  XError, sleep, classOf, focusedId, focusWindow, windowsOnActiveDesktop,
  setClipboard, sendKeys, idleMs, launch,
} from './xinput.js'

const CMD_RE = /^!term(\s|$)/
const CLASS = (process.env.TERM_CLASS || 'xfce4-terminal').toLowerCase()
const BIN = process.env.TERM_BIN || 'xfce4-terminal'
const TAB_MS = Number(process.env.TERM_TAB_MS) || 1000
const NEW_MS = Number(process.env.TERM_NEW_MS) || 900
const OPEN_TIMEOUT_MS = Number(process.env.TERM_OPEN_TIMEOUT_MS) || 6000
const CONFIRM_MS = Number(process.env.TERM_CONFIRM_MS) || 60000
// 0 = matikan penjagaan "laptop lagi dipake"
const IDLE_ENV = process.env.TERM_IDLE_MS
const IDLE_MS = IDLE_ENV === undefined || IDLE_ENV === '' || !Number.isFinite(Number(IDLE_ENV)) ? 3000 : Number(IDLE_ENV)
const MAX_LEN = 500

// Kata yang dianggap "iya". Di luar daftar ini = batal.
const YES = new Set([
  'iya', 'ya', 'y', 'yoi', 'yo', 'yup', 'yap', 'yes', 'ok', 'oke', 'okay',
  'gas', 'sip', 'siap', 'bener', 'betul', 'lanjut', 'enter', 'jalan',
  'yuk', 'hayuk', 'ayo', 'sikat', 'hajar',
])
const YES_EMOJI = /^[\s\u{1F44D}\u{1F44C}\u2705\u2714\uFE0F]+$/u

export function isYes(s) {
  // buang awalan chat bot, misal "!ai iya" -> "iya"
  const raw = String(s || '').replace(/^\s*!ai\s+/i, '')
  if (YES_EMOJI.test(raw)) return true
  const w = raw
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/(.)\1+/g, '$1') // "iyaaa" -> "iya", "yooi" -> "yoi"
    .replace(/\s+/g, ' ')
    .trim()
  return YES.has(w)
}

// Kata yang dianggap "engga" (sudah dalam bentuk setelah huruf kembar dipadatkan:
// "nggak" -> "ngak", "engga" -> "enga"). Hanya ini yang dimakan; kalimat campuran diteruskan.
const NO = new Set([
  'ga', 'gak', 'gk', 'ngak', 'nga', 'engak', 'enga', 'tidak', 'tdk', 'no', 'n', 'nope',
  'batal', 'jangan', 'stop', 'cancel', 'skip', 'gak jadi', 'ga jadi', 'ngak jadi', 'tidak jadi',
])
const NO_EMOJI = /^[\s\u{1F44E}\u274C\uFE0F]+$/u

export function isNo(s) {
  const raw = String(s || '').replace(/^\s*!ai\s+/i, '')
  if (NO_EMOJI.test(raw)) return true
  const w = raw
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return NO.has(w)
}

// Satu perintah yang sedang menunggu jawaban: { jid, id, text, t }
let pending = null
let busy = false

function ownerHere(c) {
  const { m, isOwner, owner, normalize } = c
  return (
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  )
}

function wording(e) {
  if (!(e instanceof XError)) return 'Gagal ngetik ke terminal, coba lagi nanti.'
  if (e.kind === 'sibuk') return 'Masih ngerjain perintah sebelumnya, bentar.'
  if (e.kind === 'idle') return 'Laptopnya lagi dipake, coba lagi bentar.'
  if (e.kind === 'fokus') return 'Gak bisa fokus ke terminalnya, gak jadi.'
  if (e.kind === 'buka') return 'Terminal barunya gak muncul.'
  return 'Gagal ngetik ke terminal, coba lagi nanti.'
}

// Buka jendela terminal baru di desktop aktif dan tunggu sampai muncul
async function openTerminal() {
  const before = new Set(await windowsOnActiveDesktop(CLASS))
  launch(BIN)
  const t0 = Date.now()
  while (Date.now() - t0 < OPEN_TIMEOUT_MS) {
    await sleep(250)
    const fresh = (await windowsOnActiveDesktop(CLASS)).find((id) => !before.has(id))
    if (fresh) return fresh
  }
  throw new XError('buka', 'terminal baru tidak muncul')
}

// Pastikan ada terminal yang fokus di desktop aktif. Mengembalikan { id, isNew }.
async function prepare() {
  const list = await windowsOnActiveDesktop(CLASS)
  let id
  let isNew = false
  if (list.length) {
    const cur = await focusedId()
    id = list.includes(cur) ? cur : list[0]
    if (id !== cur) {
      await focusWindow(id)
      await sleep(250)
    }
  } else {
    id = await openTerminal()
    isNew = true
    await focusWindow(id).catch(() => {})
    await sleep(250)
  }
  if ((await focusedId()) !== id) throw new XError('fokus', 'jendela terminal tidak bisa difokuskan')
  return { id, isNew }
}

async function start(c, arg) {
  if (busy) throw new XError('sibuk')
  busy = true
  try {
    if (IDLE_MS > 0 && (await idleMs()) < IDLE_MS) throw new XError('idle')
    const { id, isNew } = await prepare()
    if (isNew) {
      await sleep(NEW_MS)
    } else {
      await sendKeys('ctrl+shift+t')
      await sleep(TAB_MS)
    }
    if ((await focusedId()) !== id) throw new XError('fokus', 'fokus pindah sebelum paste')
    await setClipboard(arg)
    await sleep(100)
    await sendKeys('ctrl+shift+v')
    pending = { jid: c.jid, id, text: arg, t: Date.now() }
    console.log('term: dipaste', arg.length, 'karakter', isNew ? '(terminal baru)' : '(tab baru)')
    await c.reply('udh kupaste, udh yakin?\n```' + arg + '```')
  } finally {
    busy = false
  }
}

function run(c, arg) {
  start(c, arg).catch(async (e) => {
    console.error('term:', e.kind || '-', e.message)
    try { await c.reply(wording(e)) } catch {}
  })
}

async function confirmEnter(c) {
  const p = pending
  pending = null
  try {
    const cur = await focusedId()
    const cls = await classOf(cur)
    if (cur !== p.id || !cls.includes(CLASS)) {
      console.log('term: fokus pindah, batal enter')
      await c.reply('fokusnya pindah, gak jadi enter')
      return
    }
    await sendKeys('Return')
    console.log('term: enter')
    await c.reply('done enter')
  } catch (e) {
    console.error('term:', e.kind || '-', e.message)
    try { await c.reply('Gagal nekan enter.') } catch {}
  }
}

export async function handleTerm(c) {
  if (process.env.TERMCTL !== 'on') return false
  const { text, jid, sender, reply, allow } = c
  const t = String(text || '').trim()
  const isCmd = CMD_RE.test(t)

  // 1) Jawaban untuk perintah yang sedang menunggu
  if (pending && !isCmd) {
    if (!t || jid !== pending.jid || !ownerHere(c)) return false
    const expired = Date.now() - pending.t > CONFIRM_MS
    const yes = isYes(t)
    const no = !yes && isNo(t)
    if (expired) {
      pending = null
      if (yes || no) {
        await reply('Udah kelamaan, gak jadi enter.')
        return true
      }
      return false
    }
    if (yes) {
      await confirmEnter(c)
      return true
    }
    pending = null
    console.log('term: dibatalkan text=' + JSON.stringify(t.slice(0, 80)) + ' fromMe=' + (c.m && c.m.key && c.m.key.fromMe))
    await reply('gak jadi enter')
    // "ga"/"nggak" dkk. adalah jawaban untuk pertanyaan ini, jadi dimakan.
    // Pesan lain tetap diproses sebagai chat biasa.
    return no
  }

  // 2) Perintah !term
  if (!isCmd) return false
  if (!ownerHere(c)) {
    await denyNotOwner({ sender, reply, allow })
    return true
  }
  if (!allow(`term:${sender}`, 3, 10000)) return true
  pending = null // perintah baru menggantikan yang lama

  const arg = t.replace(/^!term\s*/, '')
  if (!arg) {
    await reply('Pakai: !term <perintah>')
    return true
  }
  if (/^close$/i.test(arg)) {
    await reply('!term close belum ada, nanti di tahap berikutnya.')
    return true
  }
  if (/[\u0000-\u001f\u007f]/.test(arg)) {
    await reply('Teksnya harus satu baris, tanpa karakter aneh.')
    return true
  }
  if (arg.length > MAX_LEN) {
    await reply(`Kepanjangan, maksimal ${MAX_LEN} karakter.`)
    return true
  }
  run(c, arg)
  return true
}
