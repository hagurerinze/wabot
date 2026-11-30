// shotbot.js: perintah !ss untuk Yuri (screenshot halaman web, owner saja)
import { screenshot, cleanupShot, ShotError } from './shot.js'
import { denyNotOwner } from './ownerguard.js'

async function run(c, link) {
  const { sock, m, jid, reply } = c
  let file = ''
  try {
    try { await sock.sendPresenceUpdate('composing', jid) } catch {}
    const r = await screenshot(link)
    file = r.file
    console.log('ss: selesai', r.host, r.bytes, 'byte')
    await sock.sendMessage(jid, { image: { url: r.file }, caption: r.host }, { quoted: m })
    console.log('ss: terkirim', r.host)
  } catch (e) {
    console.error('ss:', e.message)
    try {
      await reply(e instanceof ShotError ? e.message : 'Gagal mengambil screenshot, coba lagi nanti.')
    } catch {}
  } finally {
    if (file) await cleanupShot(file)
  }
}

const CMD = '!ssweb'
const CMD_RE = new RegExp('^' + CMD + '(\\s|$)')

export async function handleShot(c) {
  if (process.env.SCREENSHOT !== 'on') return false
  const { m, text, sender, isOwner, owner, reply, allow, normalize } = c
  if (CMD_RE.test(text) === false) return false
  const ownerHere =
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  if (ownerHere === false) {
    await denyNotOwner({ sender, reply, allow })
    return true
  }
  if (allow(`ssweb:${sender}`, 3, 60000) === false) {
    await reply('Pelan-pelan, tunggu sebentar ya.')
    return true
  }
  const link = text.slice(CMD.length).trim()
  if (!link) {
    await reply(`Kirim link https. Contoh: ${CMD} https://example.com`)
    return true
  }
  await reply('Sebentar ya, lagi kubuka.')
  run(c, link).catch((e) => console.error('ss:', e.message))
  return true
}
