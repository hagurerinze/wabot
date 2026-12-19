import { BOT_NAME } from './db.js'
import readline from 'readline'
import { askGemini } from './ai.js'
import { saveMessage, getHistory, clearHistory } from './db.js'

const CHAT = 'terminal'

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
console.log('Chat dengan ' + BOT_NAME + '. /reset hapus riwayat, /exit keluar.')

function loop() {
  rl.question('kamu> ', async (line) => {
    const q = line.trim()
    if (q === '/exit') return rl.close()
    if (q === '/reset') {
      clearHistory(CHAT)
      console.log('(riwayat terminal dihapus)')
    } else if (q) {
      try {
        const history = [...getHistory(CHAT, 9), { role: 'user', content: q }]
        const answer = await askGemini(history, undefined, 'Hagure (pemilikmu)')
        saveMessage(CHAT, 'user', q)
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
