import { BOT_NAME } from './db.js'
import readline from 'readline'
import { askGemini, summarizeChat, extractFacts, makeEpisode } from './ai.js'
import { saveMessage, getHistory, clearHistory, countMessages, getOldest, deleteMessages, getSummary, saveSummary, getFacts, addFacts, addEpisode, findEpisodes } from './db.js'
import fs from 'fs'
import os from 'os'
import { extractImageHint } from './imghint.js'

const CHAT = 'terminal'
// kunci orang untuk fakta: sama dengan owner di WA, supaya fakta terminal dan WA nyambung
const PERSON = process.env.OWNER_ID || 'terminal'

// Memori terminal: ringkasan, kartu episode, dan fakta (sama seperti chat WA)
const SUMMARY_MAX = 30
const SUMMARY_KEEP = 10
const BATCH = 20
const PAUSE_MS = 4000
const RETRY_MS = 60000
let compacting = false
let stopCompact = false
let retryAt = 0

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

// Tulis log memori di atas baris input, lalu gambar ulang "kamu>" beserta teks yang sedang diketik
let awaitingInput = false
function memLog(msg, isErr) {
  const redraw = awaitingInput && !stopCompact
  if (redraw) {
    readline.cursorTo(process.stdout, 0)
    readline.clearLine(process.stdout, 0)
  }
  if (isErr) console.error(msg)
  else console.log(msg)
  if (redraw) rl.prompt(true)
}

// Satu batch: ringkasan, kartu, dan fakta harus sukses semua dulu, baru disimpan dan pesan lama diarsipkan
async function compactBatch(n) {
  const old = getOldest(CHAT, n)
  if (old.length === 0) return 0
  const summary = await summarizeChat(getSummary(CHAT), old)
  const ep = await makeEpisode(old)
  const facts = await extractFacts(getFacts(PERSON), old)
  saveSummary(CHAT, summary)
  addEpisode(CHAT, ep.text, ep.tags, old[0]?.ts, old[old.length - 1]?.ts)
  addFacts(PERSON, facts)
  deleteMessages(old.map((x) => x.id))
  return old.length
}

async function compactAll() {
  if (compacting || Date.now() < retryAt) return
  compacting = true
  try {
    while (!stopCompact && countMessages(CHAT) > SUMMARY_MAX) {
      const n = Math.min(BATCH, countMessages(CHAT) - SUMMARY_KEEP)
      const done = await compactBatch(n)
      if (done === 0) break
      memLog('(memori: ' + done + ' pesan dirapikan, sisa ' + countMessages(CHAT) + ')')
      if (countMessages(CHAT) > SUMMARY_MAX) await sleep(PAUSE_MS)
    }
  } catch (e) {
    retryAt = Date.now() + RETRY_MS
    memLog('(memori gagal, diulang nanti: ' + e.message + ')', true)
  } finally {
    compacting = false
  }
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }
function readImg(arg) {
  const s = arg.trim()
  let file, text
  const qm = s.match(/^(["'])(.+?)\1\s*(.*)$/)
  if (qm) {
    file = qm[2]
    text = qm[3]
  } else {
    const m = s.match(/^((?:\\.|\S)+)\s*(.*)$/)
    if (!m) throw new Error('pakai: /img <lokasi file> [teks]')
    file = m[1].replace(/\\(.)/g, '$1')
    text = m[2]
  }
  if (file === '~' || file.startsWith('~/')) file = os.homedir() + file.slice(1)
  const mime = MIME[file.split('.').pop().toLowerCase()]
  if (!mime) throw new Error('format gambar tidak didukung (jpg, png, webp, gif)')
  let buf
  try {
    buf = fs.readFileSync(file)
  } catch {
    throw new Error('file tidak terbaca: ' + file)
  }
  if (buf.length > 4 * 1024 * 1024) throw new Error('gambar terlalu besar (maks 4 MB)')
  return { image: { mime, data: buf.toString('base64') }, text: text.trim() || 'Lihat gambar ini.' }
}

// Tampilkan baris "AI:" versi pendek di terminal (log bot WA tetap lengkap)
const PROV = { gemini: 'g', cloudflare: 'c', openrouter: 'o', groq: 'q' }
function shortModel(prov, full) {
  const name = String(full).split('/').pop()
  const num = (name.match(/\d+(\.\d+)?/) || [''])[0]
  return (PROV[prov] || prov[0]) + ':' + name[0] + num
}
const origLog = console.log
console.log = (...a) => {
  if (a[0] === 'AI:' && typeof a[1] === 'string') {
    const i = a[1].indexOf(':')
    return origLog('AI:', shortModel(a[1].slice(0, i), a[1].slice(i + 1)), a[2])
  }
  origLog(...a)
}
const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
console.log('Chat dengan ' + BOT_NAME + '. /reset hapus riwayat, /img <file> [teks] kirim gambar, /exit keluar.')

function loop() {
  awaitingInput = true
  rl.question('kamu> ', async (line) => {
    awaitingInput = false
    const q = line.trim()
    if (q === '/exit') {
      if (compacting) console.log('(menunggu batch memori yang lagi jalan selesai...)')
      stopCompact = true
      return rl.close()
    }
    if (q === '/reset') {
      clearHistory(CHAT)
      console.log('(riwayat terminal dihapus)')
    } else if (q) {
      try {
        let text = q
        let image
        if (q === '/img' || q.startsWith('/img ')) {
          const r = readImg(q.slice(4))
          image = r.image
          text = r.text
        }
        const history = [...getHistory(CHAT, 9), { role: 'user', content: text }]
        const imgHints = []
        const curSum = getSummary(CHAT)
        const memories = findEpisodes(CHAT, text, 4)
          .filter((e) => e.text !== curSum)
          .slice(0, 3)
          .map((e) => `(${new Date(e.ts_to).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' })}) ${e.text.slice(0, 600)}`)
        let answer = await askGemini(history, image, 'Hagure (pemilikmu)', curSum, getFacts(PERSON), undefined, { imgHints, memories })
        let stored = q
        if (image) {
          const out = extractImageHint(answer)
          answer = out.text
          const hint = imgHints.length ? imgHints[imgHints.length - 1] : out.hint
          stored = '[gambar' + (hint ? ': ' + hint : '') + '] ' + text
        }
        saveMessage(CHAT, 'user', stored)
        saveMessage(CHAT, 'model', answer)
        console.log('\n' + BOT_NAME + '> ' + answer + '\n')
        compactAll()
      } catch (e) {
        console.error('error:', e.message)
      }
    }
    loop()
  })
}
console.log('(memori: ' + (process.env.OWNER_ID ? 'fakta nyambung ke owner' : 'OWNER_ID kosong, fakta terminal terpisah') + ')')
if (countMessages(CHAT) > SUMMARY_MAX) {
  console.log('(memori: merapikan ' + countMessages(CHAT) + ' pesan lama pelan-pelan, boleh sambil chat)')
  compactAll()
}
loop()
