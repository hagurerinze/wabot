// dlbot.js: perintah !dl untuk Yuri (pilih tujuan, kirim audio, simpan ke laptop)
import { parseYoutubeUrl, fetchAudio, saveToLaptop, cleanup, enqueue } from './dl.js'
import { denyNotOwner } from './ownerguard.js'

const MB = 1024 * 1024
const pending = new Map()

const normPick = (x) =>
  ({ 'di sini': 'disini', sini: 'disini', grup: 'disini', group: 'disini', pc: 'private', pribadi: 'private', dm: 'private' })[x] || x

async function run(c, job, pick) {
  const { sock, m, jid, sender, reply, allow } = c
  const lim = job.ownerHere
    ? { maxSeconds: 1800, maxBytes: (pick === 'laptop' ? 100 : 15) * MB }
    : { maxSeconds: 600, maxBytes: 15 * MB }
  const ack = { disini: 'Di sini ya, sebentar.', private: 'Private ya, sebentar.', laptop: 'Ke laptop ya, sebentar.' }
  console.log('dl: mulai', job.link.id, pick)
  await reply(job.opts.length === 1 ? 'Sebentar ya.' : ack[pick])
  let file = ''
  try {
    const r = await enqueue(() => fetchAudio(job.link.id, lim))
    file = r.file
    console.log('dl: unduh selesai', r.id, r.size, 'byte')
    if (pick === 'laptop') {
      saveToLaptop(r.file, r.title, r.id)
      file = ''
      await reply('Udah kusimpan di laptop: ' + r.title)
      return
    }
    let to = jid
    let note = ''
    if (pick === 'private') {
      const alts = [m.key.participantAlt, m.key.remoteJidAlt, sender].filter(Boolean)
      to = alts.find((x) => x.endsWith('@s.whatsapp.net')) || sender
      if (job.ownerHere === false && allow('dlpriv', Number(process.env.DL_PRIVATE_DAILY) || 5, 86400000) === false) {
        to = jid
        note = 'Jatah kirim private hari ini sudah habis, jadi kukirim di sini.'
      }
    }
    const send = async (dest) => {
      if (dest !== jid) await sock.sendMessage(dest, { text: r.title })
      console.log('dl: mengirim audio ke', dest)
      const sent = await sock.sendMessage(dest, { audio: { url: r.file }, mimetype: 'audio/mp4' }, dest === jid ? { quoted: job.origin } : undefined)
      console.log('dl: audio terkirim, id', sent?.key?.id)
    }
    try {
      await send(to)
      if (to !== jid) await reply('Udah masuk ke private.')
    } catch (e) {
      if (to === jid) throw e
      console.error('dl kirim private:', e.message)
      await reply('Gagal kirim ke private, kukirim di sini.')
      await send(jid)
    }
    if (note) await reply(note)
  } catch (e) {
    console.error('dl:', e.message)
    const msg =
      {
        LIVE: 'Yang live nggak bisa kuunduh.',
        TOO_LONG: `Kepanjangan, maksimal ${Math.round(lim.maxSeconds / 60)} menit.`,
        TOO_BIG: 'File-nya kegedean.',
        DISK_LOW: 'Ruang disk laptop lagi mepet, nggak bisa sekarang.',
        QUEUE_FULL: 'Antreannya lagi penuh, coba lagi nanti.',
      }[e.code] || 'Gagal mengunduh. Coba lagi nanti.'
    await reply(msg)
  } finally {
    cleanup(file)
  }
}

// true = pesan ini sudah ditangani di sini
export async function handleDl(c) {
  if (process.env.DOWNLOADER !== 'on') return false
  const { m, text, jid, sender, isOwner, owner, reply, allow, normalize } = c
  const pk = `${jid}|${sender}`
  for (const [k, v] of pending) if (Date.now() - v.ts > 120000) pending.delete(k)

  const said = text.replace(/^!ai\s+/, '').trim().toLowerCase()
  const waiting = pending.get(pk)
  if (waiting && said.startsWith('!') === false) {
    const n = normPick(said)
    const pick = waiting.opts.includes(n) ? n : waiting.opts[Number(said) - 1]
    if (pick) {
      pending.delete(pk)
      run(c, waiting, pick).catch((e) => console.error('dl:', e.message))
      return true
    }
  }

  if (/^!dl(\s|$)/.test(text) === false) return false
  const ownerHere =
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  if (ownerHere === false && process.env.DL_PUBLIC !== 'on') {
    await denyNotOwner({ sender, reply, allow })
    return true
  }
  if (allow(`dl:${sender}`, ownerHere ? 3 : 1, ownerHere ? 60000 : 120000) === false) {
    await reply('Pelan-pelan, tunggu sebentar ya.')
    return true
  }
  const link = parseYoutubeUrl(text.slice(3).trim())
  if (link === null) {
    await reply('Kirim link YouTube atau YT Music (https). Contoh: !dl https://youtu.be/...')
    return true
  }
  const inGroup = jid.endsWith('@g.us')
  const opts = ownerHere
    ? inGroup ? ['disini', 'private', 'laptop'] : ['disini', 'laptop']
    : inGroup ? ['disini', 'private'] : ['disini']
  const job = { link, ownerHere, inGroup, origin: m, ts: Date.now(), opts }
  if (opts.length === 1) {
    run(c, job, 'disini').catch((e) => console.error('dl:', e.message))
    return true
  }
  pending.set(pk, job)
  await reply(
    ownerHere
      ? inGroup ? 'Mau kirim kemana? disini, private atau laptop?' : 'Mau kirim kemana? disini atau laptop?'
      : 'Mau di grup atau private? (balas: grup atau private)'
  )
  return true
}
