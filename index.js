import { noteMsg, shouldQuote } from './quotectl.js'
import { BOT_NAME } from './db.js'
import { handleDl } from './dlbot.js'
import { handleShot } from './shotbot.js'
import { handleCam } from './cambot.js'
import { handleTerm } from './termbot.js'
import { shouldIgnoreJid } from './groupallow.js'
import { denyNotOwner } from './ownerguard.js'
import { handleSave } from './save.js'
import { handleLs } from './ls.js'
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  jidNormalizedUser,
} from '@whiskeysockets/baileys'
import pino from 'pino'
import os from 'os'
import fs from 'fs'
import path from 'path'
import { execSync, execFile } from 'child_process'
import { promisify } from 'util'
import { extractImageHint } from './imghint.js'
import { saveMessage, getHistory, clearHistory, countMessages, getOldest, deleteMessages, getSummary, saveSummary, getFacts, addFacts, deleteFacts, getSelfNotes, saveSelfNotes, addProposals, getProposalDecisions, addTodos, listTodos, finishTodos, removeTodos, clearTodos, addEpisode, findEpisodes, saveSent, findSent, saveGroups, pendingOutbox, markOutbox, saveName, getNames, TODO_MAX, recordGroupMsg, getGroupRecent, saveGroupTag, getGroupTags, findGroupTagByMsg, touchLastSeen, noteSeen, gapInfo } from './db.js'
import { askGemini, summarizeChat, extractFacts, reflectOnChat, makeEpisode } from './ai.js'
import { prosesBalasan, getKonteksLokasi } from './lokasi.js'
import { getWeather } from './weather.js'
import { getSelfStatus } from './selfstat.js'
import { getActivity, takeScreenshot } from './activity.js'
import { readLink, findLinks } from './webfetch.js'
const SELF_WORD = /(?:(?:\b(?:suhu|panas|baterai|batre|baterei|battery|charger|cpu|ram|uptime|kondisi)\b)|\b(?:hdd|ssd|disk|harddisk|hard disk)\b|storage|penyimpanan|ruang (?:kosong|disk|penyimpanan))|\b(?:cpu|ram|prosesor|processor|spek|spesifikasi)\b/i
const ACTIVITY_WORD = /\b(?:ngapain|ngapa|sibuk|ngerjain|nugas|lagi\s+(?:apa|buka|pakai|pake|kerja|online|aktif|main|nonton))\b/i
const ACTIVITY_ON = (process.env.ACTIVITY_SHARE || 'on').toLowerCase() !== 'off'
let lastSs = 0
const WEATHER_WORD = /\b(?:cuaca|hujan|gerimis|mendung|payung|weather|suhu|jemur)\b/i

// ---- todo lewat obrolan biasa ----
const TODO_WORD = /\b(?:to-?do|to do|tugas)\b/i
const TODO_ADD_VERB = /\b(?:tambah|catat|masukin|masukkan)\w*/i
const TODO_DONE_WORD = /\b(?:selesai|beres|kelar)\b/i
const TODO_LIST_Q = /\b(?:to-?do|to do)\b(?:\s*(?:ku|gw|gue|aku|saya|kita))?\s*(?:apa|apaan|list|daftar|berapa)\b|\b(?:lihat|liat|cek|spill|tunjukin|kasih tau)\b[\s\S]{0,12}\b(?:to-?do|to do)\b/i

function cleanTodoText(x) {
  return String(x).replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

function applyTodoMarks(sender, marks) {
  const out = []
  const adds = marks.filter((x) => x.kind === 'ADD').flatMap((x) => x.items).map(cleanTodoText).filter(Boolean)
  if (adds.length) {
    const picked = adds.slice(0, 20)
    const r = addTodos(sender, picked)
    if (r.added > 0) out.push(`Kucatat: ${picked.join('; ')}.`)
    if (r.dup > 0) out.push(`${r.dup} sudah ada.`)
    if (r.full > 0) out.push(`${r.full} tidak muat, batasnya ${TODO_MAX} yang terbuka.`)
    if (adds.length > picked.length) out.push('Maksimal 20 per pesan, sisanya belum kucatat.')
    if (r.added > 0) out.push(`Total ${r.total} yang terbuka.`)
  }
  const dones = marks.filter((x) => x.kind === 'DONE').flatMap((x) => x.items).slice(0, 10)
  const nums = dones.filter((x) => /^\d+$/.test(x)).map(Number)
  if (nums.length) {
    const r = finishTodos(sender, nums)
    out.push(r.length ? `Beres ${r.length}: ${r.join('; ')}` : 'Nomornya nggak ada. Cek lagi lewat !todo.')
  }
  for (const kw of dones.filter((x) => !/^\d+$/.test(x))) {
    const hits = listTodos(sender)
      .map((x, i) => ({ n: i + 1, text: x.text }))
      .filter((x) => x.text.toLowerCase().includes(kw.toLowerCase()))
    if (hits.length === 1) {
      finishTodos(sender, [hits[0].n])
      out.push(`Beres: ${hits[0].text}`)
    } else if (hits.length === 0) {
      out.push(`Nggak ada todo yang cocok dengan "${kw}". Cek lewat !todo.`)
    } else {
      out.push(`"${kw}" cocok dengan beberapa todo:\n${hits.map((h) => `${h.n}. ${h.text}`).join('\n')}\nSebut nomornya ya.`)
    }
  }
  return out.join('\n')
}

// dikerjakan kode langsung, tanpa AI: lihat daftar dan selesai pakai nomor
function todoDirect(sender, q) {
  if (TODO_LIST_Q.test(q) && !TODO_ADD_VERB.test(q)) {
    const items = listTodos(sender)
    return items.length
      ? items.map((x, i) => `${i + 1}. ${x.text}`).join('\n')
      : 'Kosong. Lagi nggak ada kerjaan, atau lupa nulis?'
  }
  if (/\b(?:to-?do|to do)\b[^\d]{0,15}\d/i.test(q) && TODO_DONE_WORD.test(q) && !TODO_ADD_VERB.test(q)) {
    const nums = (q.match(/\d+/g) || []).map(Number).filter((n) => n > 0 && n <= TODO_MAX)
    if (nums.length) return applyTodoMarks(sender, [{ kind: 'DONE', items: nums.map(String) }])
  }
  return null
}

// cadangan kalau semua AI gagal: hanya menambah
function todoFallback(sender, q) {
  if (!TODO_ADD_VERB.test(q) || !TODO_WORD.test(q)) return null
  const w = q.match(/\b(?:to-?do|to do|tugas)\b/i)
  const rest = q
    .slice(w.index + w[0].length)
    .replace(/^(?:[\s,:\-]|\b(?:ku|gw|gue|aku|saya|dong|donk|ya|yuk|yuri|ttg|tentang|tambah\w*|catat\w*|masuk\w*)\b)+/i, '')
  const items = rest.split(/[\n;]+/).map(cleanTodoText).filter(Boolean)
  return items.length ? applyTodoMarks(sender, [{ kind: 'ADD', items }]) : null
}
import { generateImage } from './img.js'

const execFileAsync = promisify(execFile)

const PHONE = process.env.BOT_NUMBER
const OWNER = process.env.OWNER_ID
const BLOCKED = (process.env.BLOCKED || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

let lastImg = 0
let stickerBusy = false
const hits = new Map()

// true = boleh, false = kena batas
function allow(key, max, windowMs) {
  const now = Date.now()
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs)
  if (arr.length >= max) {
    hits.set(key, arr)
    return false
  }
  arr.push(now)
  hits.set(key, arr)
  return true
}

const cleanName = (n) =>
  (n || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 24)

const SUMMARY_MAX = 30
const SUMMARY_KEEP = 10
const compacting = new Set()
const REFLECT_MIN_MS = 6 * 3600 * 1000
let lastReflect = getSelfNotes().ts || 0
async function compactChat(key, person) {
  if (compacting.has(key)) return
  if (countMessages(key) <= SUMMARY_MAX) return
  compacting.add(key)
  try {
    const old = getOldest(key, countMessages(key) - SUMMARY_KEEP)
    const summary = await summarizeChat(getSummary(key), old)
    saveSummary(key, summary)
    try {
      const ep = await makeEpisode(old)
      addEpisode(key, ep.text, ep.tags, old[0]?.ts, old[old.length - 1]?.ts)
    } catch (e) {
      console.error('kartu gagal:', e.message)
    }
    try {
      addFacts(person, await extractFacts(getFacts(person), old))
    } catch (e) {
      console.error('fakta gagal:', e.message)
    }
    if (Date.now() - lastReflect > REFLECT_MIN_MS) {
      lastReflect = Date.now()
      try {
        const cur = getSelfNotes()
        const r = await reflectOnChat(cur.body, old, getProposalDecisions(), cur.reason)
        if (r.notes !== null && r.notes !== cur.body) saveSelfNotes(r.notes, 'refleksi')
        addProposals(r.proposals)
        console.log('catatan: refleksi selesai,', r.proposals.length, 'usulan')
      } catch (e) {
        console.error('catatan gagal:', e.message)
      }
    }
    deleteMessages(old.map((x) => x.id))
    console.log('summary: updated,', old.length, 'messages')
  } catch (e) {
    console.error('summary gagal:', e.message)
  } finally {
    compacting.delete(key)
  }
}

let outboxTimer = null
let groupsTimer = null
let summaryTimer = null
let backlogTimer = null
let warnedUnlinked = false

process.on('unhandledRejection', (e) => console.log('Error (diabaikan):', e?.message || e))
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth')
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    shouldIgnoreJid,
  })

  // Penautan nomor dilakukan lewat link.js (kode pairing atau QR), bukan dari sini.
  // Memanggil requestPairingCode pada sesi yang sudah tertaut bisa merusak creds.
  // Tanda sudah tertaut: creds.account (creds.registered hanya terisi di mode kode, tidak di mode QR).
  if (!sock.authState.creds.account && !warnedUnlinked) {
    warnedUnlinked = true
    console.log('Belum tertaut ke WhatsApp. Hentikan bot, lalu jalankan: node --env-file=.env link.js')
  }

  sock.ev.on('creds.update', saveCreds)

  const startedAt = Date.now()
  const sum = { counts: {}, empty: 0, lastTs: 0 }
  const fmtTs = (s) => {
    const d = new Date(s * 1000)
    const p = (n) => String(n).padStart(2, '0')
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  }
  clearInterval(summaryTimer)
  summaryTimer = setInterval(() => {
    const parts = Object.entries(sum.counts).map(([k, v]) => k + ' ' + v)
    if (!parts.length) return
    console.log('ringkasan 10s: ' + parts.join(', ') + (sum.empty ? ' (kosong ' + sum.empty + ')' : '') +
      (sum.lastTs ? ', pesan terakhir ' + fmtTs(sum.lastTs) : ''))
    sum.counts = {}
    sum.empty = 0
    sum.lastTs = 0
  }, 10 * 1000)
  const backlog = { lastOldAt: 0, lastTs: 0 }
  const envWarn = process.env.BACKLOG_WARN_MIN
  const warnMin = envWarn !== undefined && envWarn !== '' && Number.isFinite(Number(envWarn)) ? Number(envWarn) : 30
  clearInterval(backlogTimer)
  if (warnMin > 0) {
    backlogTimer = setInterval(() => {
      if (Date.now() - backlog.lastOldAt > 2 * 60 * 1000) return
      console.log('Antrean offline belum selesai setelah ' + Math.round((Date.now() - startedAt) / 60000) +
        ' menit (pesan terakhir yang diproses: ' + fmtTs(backlog.lastTs) +
        '). Kalau bot tidak membalas pesan baru, coba link.js')
    }, warnMin * 60 * 1000)
  }
  sock.ev.on('connection.update', ({ connection, lastDisconnect, receivedPendingNotifications }) => {
    if (receivedPendingNotifications) {
      console.log('antrean offline: server selesai mengirim, ' + Math.round((Date.now() - startedAt) / 1000) + ' detik sejak koneksi dibuat')
    }
    if (connection === 'open') {
      console.log('Bot terhubung')
      const refreshGroups = async () => {
        try {
          const all = await sock.groupFetchAllParticipating()
          saveGroups(Object.values(all).map((g) => ({ jid: g.id, name: g.subject || g.id })))
        } catch (e) {
          console.error('daftar grup:', e.message)
        }
      }
      refreshGroups()
      clearInterval(groupsTimer)
      groupsTimer = setInterval(refreshGroups, 30 * 60 * 1000)
      clearInterval(outboxTimer)
      let outboxBusy = false
      outboxTimer = setInterval(async () => {
        if (outboxBusy) return
        outboxBusy = true
        try {
          for (const row of pendingOutbox()) {
            try {
              await sock.sendMessage(row.jid, { text: row.text })
              markOutbox(row.id, 'sent')
              console.log('kotak keluar: terkirim ke', row.jid)
            } catch (e) {
              markOutbox(row.id, row.attempts + 1 >= 3 ? 'failed' : 'pending', e.message)
              console.error('kotak keluar gagal:', e.message)
            }
            await new Promise((r) => setTimeout(r, 1500))
          }
        } finally {
          outboxBusy = false
        }
      }, 3000)
    }
    if (connection === 'close') {
      clearInterval(outboxTimer)
      clearInterval(groupsTimer)
      clearInterval(summaryTimer)
      clearInterval(backlogTimer)
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      if (code !== DisconnectReason.loggedOut) {
        console.log('Terputus (kode ' + code + '), mencoba konek lagi...')
        start()
      } else {
        console.log('Logout. Hapus folder auth lalu jalankan ulang.')
      }
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    sum.counts[type] = (sum.counts[type] || 0) + messages.length
    for (const x of messages) {
      if (!x.message) sum.empty++
      const t = Number(x.messageTimestamp) || 0
      if (t > sum.lastTs) sum.lastTs = t
      if (t && Date.now() / 1000 - t > 600) {
        backlog.lastOldAt = Date.now()
        if (t > backlog.lastTs) backlog.lastTs = t
      }
    }
    if (type === 'notify') console.log('UPSERT', type, messages.length, messages.map((x) =>
      (x.key.fromMe ? 'me' : 'in') + ':' + (x.key.remoteJid.endsWith('@g.us') ? 'g' : 'dm') + ':' +
      (Object.keys(x.message || {})[0] || 'kosong') + ':' +
      Math.round(Date.now() / 1000 - Number(x.messageTimestamp)) + 's').join(' '))
    if (type !== 'notify') {
      for (const x of messages) {
        try {
          if (!x.message || x.key.fromMe) continue
          const rj = x.key.remoteJid || ''
          const sd = x.key.participant || rj
          noteSeen(rj.endsWith('@g.us') ? `${rj}|${sd}` : rj, (Number(x.messageTimestamp) || 0) * 1000)
        } catch {}
      }
      return
    }
    const m = messages[0]
    if (!m.message || m.key.fromMe) return

    let text =
      m.message.conversation ||
      m.message.extendedTextMessage?.text ||
      m.message.imageMessage?.caption ||
      ''

    const ctx =
      m.message.extendedTextMessage?.contextInfo ||
      m.message.imageMessage?.contextInfo ||
      m.message.stickerMessage?.contextInfo
    const mentioned = (ctx?.mentionedJid || []).map(jidNormalizedUser)
    const me = [sock.user?.id, sock.user?.lid].filter(Boolean).map(jidNormalizedUser)
    const isMentioned = mentioned.some((j) => me.includes(j))
    if (mentioned.length) console.log('mention:', mentioned, 'bot:', me)
    // reply ke pesan bot dan chat pribadi juga dianggap !ai
    const quotedFrom = ctx?.participant ? jidNormalizedUser(ctx.participant) : ''
    const isReplyToBot = !!quotedFrom && me.includes(quotedFrom)
    const isDM = /@(s\.whatsapp\.net|lid)$/.test(m.key.remoteJid)
    const resolveTags = (t) => {
      const names = getNames(mentioned)
      return t
        .replace(/@(\d+)/g, (full, num) => {
          const j = mentioned.find((x) => x.split('@')[0].split(':')[0] === num)
          if (!j || me.includes(j)) return ''
          return '@' + (names.get(j) || 'seseorang')
        })
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
    }
    const qm = ctx?.quotedMessage
    const quotedText = (
      qm?.conversation || qm?.extendedTextMessage?.text || qm?.imageMessage?.caption || (qm?.stickerMessage ? '[stiker]' : '')
    ).trim()
    if (!text.startsWith('!') && text.trim() && (isMentioned || isReplyToBot || isDM)) {
      text = '!ai ' + text.trim()
    }
    const isSticker = Boolean(m.message.stickerMessage)
    if (isSticker && (isReplyToBot || isDM)) text = '!ai (mengirim stiker)'

    const jid = m.key.remoteJid
    const sender = m.key.participant || m.key.remoteJid
    if (BLOCKED.includes(sender)) return
    try {
      const nm = OWNER && sender === OWNER ? 'Hagure' : cleanName(m.pushName)
      if (nm && !sender.endsWith('@g.us')) {
        const js = [sender, m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(jidNormalizedUser)
        saveName(js, nm)
      }
    } catch (e) {
      console.error('simpan nama:', e.message)
    }
    if (text.startsWith('!')) console.log('cmd:', text.split(' ')[0], '| dari:', sender)
    const isOwner = OWNER && sender === OWNER
    // di grup, riwayat dipisah per orang
    const key = jid.endsWith('@g.us') ? `${jid}|${sender}` : jid
    const prevSeen = touchLastSeen(key, (Number(m.messageTimestamp) || 0) * 1000 || Date.now())

    noteMsg(jid, sender)
    const quoteOpt = () => (shouldQuote(jid, sender) ? { quoted: m } : undefined)
    const reply = (t) => sock.sendMessage(jid, { text: t }, quoteOpt())
    const replyMulti = async (t) => {
      let parts = String(t || '')
        .split(/^\s*\[next\]\s*$/gim)
        .map((x) => x.replace(/\[next\]/gi, '').trim())
        .filter(Boolean)
      if (parts.length > 3) parts = [...parts.slice(0, 2), parts.slice(2).join('\n')]
      if (parts.length <= 1) {
        const r1 = await reply(parts[0] || String(t || '').replace(/\[next\]/gi, '').trim() || '...')
        return r1?.key?.id ? [r1.key.id] : []
      }
      const ids = []
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) {
          try { await sock.sendPresenceUpdate('composing', jid) } catch {}
          await new Promise((r) => setTimeout(r, Math.min(2000, 600 + parts[i].length * 30)))
        }
        const ri = await sock.sendMessage(jid, { text: parts[i] }, i === 0 ? quoteOpt() : undefined)
        if (ri?.key?.id) ids.push(ri.key.id)
      }
      try { await sock.sendPresenceUpdate('paused', jid) } catch {}
      return ids
    }

    // catatan grup (15 pesan terakhir per grup) dan balasan untuk @all
    if (jid.endsWith('@g.us') && process.env.GROUP_NOTES === 'on') {
      const plain = text.replace(/^!ai\s+/, '').trim()
      const callerName = isOwner ? 'Hagure' : cleanName(m.pushName) || 'seseorang'
      if (plain && plain.startsWith('!') === false) {
        try {
          recordGroupMsg(jid, callerName, plain.slice(0, 300))
        } catch (e) {
          console.error('catat pesan grup:', e.message)
        }
      }
      if (ctx?.nonJidMentions && /@all\b/i.test(text) && isMentioned === false && isReplyToBot === false) {
        if (allow(`all:${jid}`, 1, 120000)) {
          try {
            try { await sock.sendPresenceUpdate('composing', jid) } catch {}
            const lines = getGroupRecent(jid, 15).map((r) => `${r.name}: ${r.text}`).join('\n')
            const past = getGroupTags(jid, 3)
              .map((t) => `- ${t.caller} menge-tag semua, kamu menjawab: ${t.answer}`)
              .join('\n')
            const groupContext =
              `Obrolan terakhir di grup (yang paling bawah paling baru):\n${lines}` +
              (past ? `\n\nTag @all sebelumnya di grup ini:\n${past}` : '')
            const prompt = `${callerName} baru saja menge-tag semua anggota grup dengan @all. Tanggapi dengan gayamu sendiri, singkat, seperti anggota grup yang ikut nimbrung.`
            const answer = await askGemini([{ role: 'user', content: prompt }], undefined, callerName, '', [], getSelfNotes().body, { groupContext })
            if (answer) {
              const sentIds = await replyMulti(answer)
              try {
                saveSent(sentIds, jid, sender, callerName, '@all')
                saveGroupTag(jid, callerName, lines, answer, sentIds)
                recordGroupMsg(jid, BOT_NAME, answer.replace(/\s*\[next\]\s*/gi, ' ').trim().slice(0, 300))
              } catch (e) {
                console.error('catat tag @all:', e.message)
              }
            }
          } catch (e) {
            console.error('balas @all:', e.message)
          }
        }
        return
      }
    }

    if (await handleLs({ m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser, isMentioned, isReplyToBot, me })) return
    if (await handleSave({ m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser, isMentioned, isReplyToBot, me })) return
    if (await handleTerm({ sock, m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser })) return
    if (await handleDl({ sock, m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser })) return
    if (await handleShot({ sock, m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser })) return
    if (await handleCam({ sock, m, text, jid, sender, isOwner, owner: OWNER, reply, allow, normalize: jidNormalizedUser, askGemini, getSelfNotes })) return
    if (/^!desktop(\s|$)/.test(text)) {
      const ownerHere =
        isOwner ||
        Boolean(OWNER && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(jidNormalizedUser).includes(OWNER))
      if (!ownerHere) return denyNotOwner({ sender, reply, allow })
      if (!allow(`desk:${sender}`, 3, 10000)) return
      const { execFile: bspcExec } = await import('node:child_process')
      const bspc = (args) =>
        new Promise((resolve, reject) => {
          bspcExec('bspc', args, { timeout: 3000 }, (err, out) => (err ? reject(err) : resolve(String(out).trim())))
        })
      const arg = text.slice(8).trim()
      try {
        if (arg === '') {
          const cur = await bspc(['query', '-D', '-d', '--names'])
          const num = ['I', 'II', 'III', 'IV'].indexOf(cur) + 1
          let line = 'Sekarang di desktop ' + cur
          if (num > 0 && allow('deskai', 6, 60000)) {
            try {
              const prompt = `Hagure baru saja menanyakan lewat WhatsApp laptopnya sekarang lagi di desktop berapa. Jawabannya: desktop ${num}. Jawab dengan gayamu sendiri, satu kalimat pendek, sebut angka ${num} persis, dan jangan memakai [next].`
              const ans = await askGemini([{ role: 'user', content: prompt }], undefined, 'Hagure (pemilikmu)', '', [], getSelfNotes().body, {})
              const clean = String(ans || '').replace(/\s*\[next\]\s*/gi, ' ').trim()
              if (clean && clean.length <= 300 && clean.includes(String(num))) line = clean
            } catch (e) {
              console.error('balas desktop:', e.message)
            }
          }
          return reply(line)
        }
        if (!/^[1-4]$/.test(arg)) return reply('Desktop-nya cuma 1 sampai 4.')
        await bspc(['desktop', '-f', '^' + arg])
        const fixed = ['Udah tuh.', 'Udah tuh, males banget sih.', 'Nih, udah pindah.', 'Iya iya, udah.']
        let line = fixed[Math.floor(Math.random() * fixed.length)]
        if (allow('deskai', 6, 60000)) {
          try {
            const prompt = `Hagure baru saja menyuruhmu lewat WhatsApp memindahkan desktop laptopnya ke desktop ${arg}, dan itu sudah berhasil kamu lakukan. Balas dengan gayamu sendiri, satu kalimat pendek, jangan memakai [next], dan jangan bilang gagal.`
            const ans = await askGemini([{ role: 'user', content: prompt }], undefined, 'Hagure (pemilikmu)', '', [], getSelfNotes().body, {})
            const clean = String(ans || '').replace(/\s*\[next\]\s*/gi, ' ').trim()
            if (clean && clean.length <= 300) line = clean
          } catch (e) {
            console.error('balas desktop:', e.message)
          }
        }
        return reply(line)
      } catch (e) {
        console.error('desktop:', e.message)
        return reply('Gagal. Bspwm-nya lagi nggak jalan, atau aku nggak bisa menjangkaunya.')
      }
    }

    if (text === '!ping') {
      await reply('pong')
    } else if (text === '!help') {
      await reply(
        'Command:\n!ping\n!help\n!uptime\n!ai <pertanyaan> (bisa kirim gambar)\n' +
        '!sticker (kirim gambar dengan caption ini)\n!history\n!reset\n!forget (hapus fakta tentangmu)\n!todo (daftar tugas pribadi, tiap orang punya sendiri)\n\n' +
        'Pesan !ai dikirim ke layanan AI (Gemini, Cloudflare, dan lainnya) dan disimpan di laptop owner. !reset menghapus riwayatmu. Daftar !todo juga disimpan di laptop owner tapi daftarnya tidak dikirim ke AI (pesan yang kamu ketik tentang todo tetap lewat AI seperti pesan biasa), dan !todo kosongkan menghapus semuanya.' +
        (process.env.GROUP_NOTES === 'on'
          ? '\n\nCatatan grup: di grup, 15 pesan terakhir (maks 300 huruf per pesan, tanpa yang diawali !) dicatat di laptop owner untuk fitur tag @all. Saat ada yang men-tag semua orang, Yuri membaca catatan itu dan isinya dikirim ke layanan AI. Pesanmu tercatat walau kamu tidak bicara ke bot.'
          : '') +
        '\n\nKhusus owner:\n!sysinfo\n!img <deskripsi>\n!dl <link YouTube>\n!ss (layar laptop)\n!ssweb <link> (screenshot web)\n!desktop [1-4]\n!cam (foto kamera laptop)'
      )
    } else if (text === '!todo' || /^!todo\s/.test(text)) {
      if (!isOwner && !allow(`todo:${sender}`, 10, 60000)) return reply('Pelan-pelan, tunggu sebentar ya.')
      const body = text.slice(5).trim()
      const head = body.split(/\s+/)[0].toLowerCase()
      if (body === '' || head === 'list') {
        const items = listTodos(sender)
        await reply(
          items.length
            ? items.map((x, i) => `${i + 1}. ${x.text}`).join('\n')
            : 'Kosong. Lagi nggak ada kerjaan, atau lupa nulis?'
        )
      } else if (head === 'kosongkan') {
        clearTodos(sender)
        await reply('Semua todo-mu sudah kuhapus.')
      } else if (head === 'selesai' || head === 'hapus') {
        const nums = body.split(/[\s,]+/).slice(1).map(Number).filter((n) => Number.isInteger(n) && n > 0)
        const done = head === 'selesai' ? finishTodos(sender, nums) : removeTodos(sender, nums)
        await reply(
          done.length
            ? `${head === 'selesai' ? 'Beres' : 'Kuhapus'} ${done.length}: ${done.join('; ')}`
            : 'Nomornya nggak ada. Cek lagi lewat !todo.'
        )
      } else {
        const raw = head === 'tambah' ? body.slice(6) : body
        const clean = (x) => x.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200)
        const all = raw.split(/[\n;]+/).map(clean).filter(Boolean)
        const picked = all.slice(0, 20)
        if (picked.length === 0) return reply('Mau nulis apa? Contoh: !todo beli kabel')
        const r = addTodos(sender, picked)
        const out = []
        if (r.added > 0) out.push(`Oke, kucatat ${r.added} item.`)
        if (r.dup > 0) out.push(`${r.dup} sudah ada.`)
        if (r.full > 0) out.push(`${r.full} tidak muat, batasnya ${TODO_MAX} yang terbuka.`)
        if (all.length > picked.length) out.push('Maksimal 20 per pesan, sisanya belum kucatat.')
        if (r.added > 0) out.push(`Total ${r.total} yang terbuka.`)
        await reply(out.join(' '))
      }
    } else if (text === '!forget') {
      deleteFacts(sender)
      await reply('Oke, fakta tentangmu sudah kuhapus.')
    } else if (text === '!uptime') {
      const s = Math.floor(os.uptime())
      const h = Math.floor(s / 3600)
      const mnt = Math.floor((s % 3600) / 60)
      await reply(`Laptop nyala: ${h} jam ${mnt} menit`)
    } else if (text === '!sysinfo') {
      if (!isOwner) return denyNotOwner({ sender, reply, allow })
      const meminfo = fs.readFileSync('/proc/meminfo', 'utf8')
      const get = (k) => Number(meminfo.match(new RegExp(k + ':\\s+(\\d+)'))[1]) / 1024
      const total = get('MemTotal')
      const avail = get('MemAvailable')
      let temp = '-'
      try {
        temp = Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 1000 + ' C'
      } catch {}
      const disk = execSync("df -h / | awk 'NR==2{print $3\"/\"$2\" (\"$5\")\"}'").toString().trim()
      const load = os.loadavg().map((x) => x.toFixed(2)).join(' ')
      await reply(
        `RAM: ${(total - avail).toFixed(0)}/${total.toFixed(0)} MB\n` +
        `Load: ${load}\nSuhu: ${temp}\nDisk /: ${disk}`
      )
    } else if (text === '!history') {
      const h = getHistory(key, 5)
      await reply(h.length ? h.map((x) => `${x.role}: ${x.content}`).join('\n') : 'Belum ada riwayat.')
    } else if (text === '!reset') {
      clearHistory(key)
      await reply('Riwayat kamu dihapus.')
    } else if (text === '!sticker') {
      if (!m.message.imageMessage) return reply('Kirim gambar dengan caption !sticker')
      if (!isOwner && !allow(`st:${sender}`, 3, 60000)) {
        return reply('Pelan-pelan, tunggu sebentar ya.')
      }
      if (stickerBusy) return reply('Lagi membuat stiker lain, coba lagi sebentar.')
      stickerBusy = true
      const id = Date.now()
      const inFile = path.join(os.tmpdir(), `st-${id}.jpg`)
      const outFile = path.join(os.tmpdir(), `st-${id}.webp`)
      try {
        const buf = await downloadMediaMessage(m, 'buffer', {}, {
          logger: pino({ level: 'silent' }),
          reuploadRequest: sock.updateMediaMessage,
        })
        if (buf.length > 5 * 1024 * 1024) return reply('Gambar terlalu besar (maks 5 MB).')
        fs.writeFileSync(inFile, buf)
        await execFileAsync('ffmpeg', [
          '-y', '-i', inFile,
          '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
          '-c:v', 'libwebp', '-quality', '70', '-an', outFile,
        ], { timeout: 20000 })
        await sock.sendMessage(jid, { sticker: fs.readFileSync(outFile) }, { quoted: m })
      } catch (e) {
        console.error(e.message)
        await reply('Gagal membuat stiker.')
      } finally {
        stickerBusy = false
        fs.rmSync(inFile, { force: true })
        fs.rmSync(outFile, { force: true })
      }
    } else if (/^!ss(\s|$)/i.test(text)) {
      if (!isOwner) return denyNotOwner({ sender, reply, allow })
      const tungguSs = 15000 - (Date.now() - lastSs)
      if (tungguSs > 0) return reply(`Tunggu ${Math.ceil(tungguSs / 1000)} detik lagi.`)
      lastSs = Date.now()
      try {
        const shot = takeScreenshot()
        await sock.sendMessage(jid, { image: shot, caption: 'Layar laptop sekarang' }, { quoted: m })
      } catch (e) {
        console.error('screenshot:', e.message)
        await reply('Gagal mengambil screenshot, layar tidak bisa diakses.')
      }
    } else if (text.startsWith('!img ')) {
      if (!isOwner) return denyNotOwner({ sender, reply, allow })
      const prompt = text.slice(5).trim()
      if (!prompt) return reply('Contoh: !img kucing astronot di bulan')
      if (prompt.length > 300) return reply('Deskripsi terlalu panjang (maks 300 huruf).')
      const wait = 20000 - (Date.now() - lastImg)
      if (wait > 0) return reply(`Tunggu ${Math.ceil(wait / 1000)} detik lagi.`)
      lastImg = Date.now()
      try {
        const img = await generateImage(prompt)
        await sock.sendMessage(jid, { image: img, caption: prompt }, { quoted: m })
      } catch (e) {
        console.error(e.message)
        if (e.message.includes('429')) {
          await reply('Jatah gambar gratis hari ini habis, coba lagi besok.')
        } else {
          await reply('Gagal membuat gambar, coba lagi nanti.')
        }
      }
    } else if (text.startsWith('!ai ')) {
      if (!isOwner) {
        if (!allow(`ai:${sender}`, 5, 60000)) return reply('Pelan-pelan, tunggu sebentar ya.')
        if (!allow(`aid:${sender}`, 50, 86400000)) return reply('Jatah AI-mu hari ini habis, coba lagi besok.')
        if (!allow('ai:all', 300, 86400000)) return reply('Jatah AI hari ini habis untuk semua orang, coba lagi besok.')
      }
      const q = resolveTags(text.slice(4).trim())
      if (!q) return reply('Contoh: !ai apa itu Debian?')
      const who = isOwner
          ? 'Hagure (pemilikmu)'
          : `${cleanName(m.pushName) || 'tidak diketahui'} (bukan pemilik)`
      const todoMode = TODO_WORD.test(q)
      if (todoMode) {
        const direct = todoDirect(sender, q)
        if (direct) return reply(direct)
      }
      const todoMarks = []
      let weather = ''
      const selfstat = SELF_WORD.test(q) ? getSelfStatus() : ''
      const activity = ACTIVITY_ON && ACTIVITY_WORD.test(q) ? getActivity() : ''
      if (activity) console.log('aktivitas:', activity)
      const curSum = getSummary(key)
      const memories = findEpisodes(key, q, 4)
        .filter((e) => e.text !== curSum)
        .slice(0, 3)
        .map((e) => `(${new Date(e.ts_to).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' })}) ${e.text.slice(0, 600)}`)
      if (memories.length) console.log('kartu terpakai:', memories.length)
      if (WEATHER_WORD.test(q)) {
        try {
          weather = await getWeather()
        } catch (e) {
          console.error('cuaca:', e.message)
          weather = 'tidak tersedia sekarang (gagal diambil), jangan mengarang cuaca'
        }
      }
      try {
        let image
        if (m.message.imageMessage) {
          const buf = await downloadMediaMessage(m, 'buffer', {}, {
            logger: pino({ level: 'silent' }),
            reuploadRequest: sock.updateMediaMessage,
          })
          if (buf.length > 4 * 1024 * 1024) return reply('Gambar terlalu besar (maks 4 MB).')
          image = {
            mime: m.message.imageMessage.mimetype || 'image/jpeg',
            data: buf.toString('base64'),
          }
        } else if (isSticker) {
          const sbuf = await downloadMediaMessage(m, 'buffer', {}, {
            logger: pino({ level: 'silent' }),
            reuploadRequest: sock.updateMediaMessage,
          })
          if (sbuf.length <= 1024 * 1024) image = { mime: 'image/webp', data: sbuf.toString('base64') }
        }
        const rec = isReplyToBot && ctx?.stanzaId && jid.endsWith('@g.us') ? findSent(ctx.stanzaId) : null
        const tagCtx = isReplyToBot && ctx?.stanzaId && jid.endsWith('@g.us') ? findGroupTagByMsg(ctx.stanzaId) : null
        const groupContext = tagCtx
          ? `Kamu tadi membalas tag @all dari ${tagCtx.caller}. Obrolan grup sebelum tag itu:\n${tagCtx.context}\n\nBalasanmu waktu itu: ${tagCtx.answer}`
          : undefined
        const lintas = Boolean(rec) && rec.to_sender !== sender
        if (lintas) console.log('reply lintas orang:', rec.to_name, '<-', sender)
        const qctx = quotedText
          ? lintas
            ? `[membalas pesan ${BOT_NAME} yang tadinya jawaban untuk ${rec.to_name}${rec.question ? ` (soal: "${rec.question}")` : ''}, bukan untuk orang yang sedang bicara sekarang: "${quotedText.slice(0, 300)}"] `
            : `[membalas pesan ${isReplyToBot ? BOT_NAME : 'orang lain'}: "${quotedText.slice(0, 300)}"] `
          : ''
        const stored = isSticker ? `[stiker] ${qctx}`.trim() : image ? `[gambar] ${qctx}${q}` : `${qctx}${q}`
        const history = [...getHistory(key, 9), { role: 'user', content: stored }]
        const linkMode = (process.env.LINK_READER || 'owner').toLowerCase()
        const urls = linkMode === 'off' ? [] : findLinks(q)
        let links = []
        if (urls.length) {
          const okUser =
            linkMode === 'all'
              ? allow(`link:${sender}`, 5, 3600000) && allow('link:all', 100, 86400000)
              : linkMode === 'owner' && isOwner
          if (okUser) {
            try { await sock.sendPresenceUpdate('composing', jid) } catch {}
            const got = await Promise.all(urls.map((u) => readLink(u)))
            links = got.map((r, i) => (r.ok ? { url: r.url, text: r.text } : { url: urls[i], fail: r.why }))
            console.log('baca link:', got.map((r) => (r.ok ? 'ok' : r.why)).join(', '))
          } else {
            links = urls.map((u) => ({ url: u, fail: BOT_NAME + ' belum diizinkan membuka link untuk orang ini, atau jatahnya habis' }))
          }
        }
        const imgHints = []
        const askArgs = [who, getSummary(key), getFacts(sender), getSelfNotes().body, { todo: todoMode, marks: todoMarks, imgHints, weather, selfstat, activity, memories, links, groupContext, lokasi: getKonteksLokasi(Boolean(isOwner)), gap: gapInfo(prevSeen, jid.endsWith('@g.us')) }]
        let answer
        let sawImage = Boolean(image)
        try {
          answer = await askGemini(history, image, ...askArgs)
        } catch (e) {
          if (!isSticker && !image) throw e
          sawImage = false
          const blindText = isSticker
            ? `${qctx}(mengirim stiker, tapi kamu lagi ga bisa lihat isinya sekarang)`
            : `${qctx}${q ? q + ' ' : ''}(mengirim foto, tapi kamu lagi ga bisa lihat isinya sekarang)`
          const blind = [...getHistory(key, 9), { role: 'user', content: blindText }]
          answer = await askGemini(blind, undefined, ...askArgs)
        }
        // buang penanda [[GAMBAR: ...]]; petunjuk dipakai hanya kalau gambar benar-benar terlihat
        const imgOut = extractImageHint(answer)
        answer = imgOut.text
        answer = prosesBalasan(Boolean(isOwner), answer)
        const imgHint = imgHints.length ? imgHints[imgHints.length - 1] : imgOut.hint
        const storedSave = sawImage && imgHint
          ? stored.replace(/^\[(stiker|gambar)\]/, (_, k) => `[${k}: ${imgHint}]`)
          : stored
        const todoNote = todoMode ? applyTodoMarks(sender, todoMarks) : ''
        const finalText = [answer, todoNote].filter(Boolean).join('\n\n')
        if (!finalText) throw new Error('jawaban kosong')
        saveMessage(key, 'user', storedSave)
        saveMessage(key, 'model', String(answer || '').replace(/\s*\[next\]\s*/gi, '\n\n').trim() || '(todo diproses)')
        const sentIds = await replyMulti(finalText)
        if (jid.endsWith('@g.us')) {
          try { recordGroupMsg(jid, BOT_NAME, String(answer || '').replace(/\s*\[next\]\s*/gi, ' ').trim().slice(0, 300)) } catch {}
        }
        if (jid.endsWith('@g.us')) {
          try {
            saveSent(sentIds, jid, sender, String(who).replace(/\s*\(.*?\)\s*$/, '').trim() || 'seseorang', String(q).slice(0, 120))
          } catch (e) {
            console.error('catat pesan terkirim:', e.message)
          }
        }
        compactChat(key, sender)
      } catch (e) {
        console.error(e.message)
        const fb = todoMode ? todoFallback(sender, q) : null
        await reply(fb ? `${fb}\n(AI lagi error, jadi kucatat langsung.)` : 'AI lagi error, coba lagi nanti.')
      }
    }
  })
}

start()
