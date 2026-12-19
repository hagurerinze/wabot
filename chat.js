import { BOT_NAME } from './db.js'
import readline from 'readline'
import { askGemini } from './ai.js'
import { saveMessage, getHistory, clearHistory } from './db.js'
import fs from 'fs'
import os from 'os'
import { extractImageHint } from './imghint.js'

const CHAT = 'terminal'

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
  rl.question('kamu> ', async (line) => {
    const q = line.trim()
    if (q === '/exit') return rl.close()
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
        let answer = await askGemini(history, image, 'Hagure (pemilikmu)', undefined, undefined, undefined, { imgHints })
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
      } catch (e) {
        console.error('error:', e.message)
      }
    }
    loop()
  })
}
loop()
