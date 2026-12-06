// cambot.js: perintah !cam (foto dari webcam laptop, owner saja)
import { takePhoto, cleanupPhoto, CamError } from './cam.js'
import { denyNotOwner } from './ownerguard.js'
import { teksCadangan, pilihBentuk } from './komentar.js'
import { komentarAI } from './komentarai.js'
import { getLabelLokasi } from './lokasi.js'

const CMD_RE = /^!cam(\s|$)/

const LAGI = [
  'lagi dipake',
  'lagi dipake nih, bentar',
  'kameranya lagi dipake',
  'masih dipake, tunggu dikit',
]
const BARU = [
  'baru aja dipake',
  'barusan kan, tunggu bentar',
  'baru dipake tadi, sabar dikit',
  'baru kepake nih, bentar lagi',
]
const last = { lagi: -1, baru: -1 }

function pick(list, key) {
  let i = Math.floor(Math.random() * list.length)
  if (list.length > 1 && i === last[key]) i = (i + 1) % list.length
  last[key] = i
  return list[i]
}

function wording(e) {
  if (!(e instanceof CamError)) return 'Gagal mengambil foto, coba lagi nanti.'
  if (e.kind === 'sibuk' || e.kind === 'dipakai') return pick(LAGI, 'lagi')
  if (e.kind === 'baru') return pick(BARU, 'baru')
  if (e.kind === 'tidakada') return 'Kameranya tidak terdeteksi.'
  if (e.kind === 'izin') return 'Tidak ada izin ke kamera.'
  return 'Gagal mengambil foto, coba lagi nanti.'
}

async function run(c) {
  const { sock, m, jid, reply } = c
  let file = ''
  try {
    try { await sock.sendPresenceUpdate('composing', jid) } catch {}
    const r = await takePhoto()
    file = r.file
    console.log('cam: selesai', r.bytes, 'byte', r.ms, 'ms')
    const fb = teksCadangan(true)
    const lok = getLabelLokasi(true)
    const bentuk = pilihBentuk(Boolean(fb.teks) || process.env.CAM_AI === 'on')
    const kirimFoto = (caption) => {
      const img = { image: { url: r.file } }
      if (caption) img.caption = caption
      return sock.sendMessage(jid, img, { quoted: m })
    }
    const tanyaAI = async (batasMs) => {
      const t0 = Date.now()
      const t = await komentarAI({
        askGemini: c.askGemini, getSelfNotes: c.getSelfNotes, file: r.file,
        label: lok ? lok.label : null, sumber: lok ? lok.sumber : null, totalMs: batasMs,
      })
      console.log('cam: ai', t ? 'ok' : 'kosong', Date.now() - t0, 'ms')
      return t
    }
    let teks = ''
    let sumber = '-'
    if (bentuk === 'caption') {
      const ai = await tanyaAI(Number(process.env.CAM_AI_CAPTION_MS) || 8000)
      teks = ai || fb.teks
      sumber = ai ? 'ai' : (fb.sumber || '-')
      await kirimFoto(teks)
    } else {
      await kirimFoto('')
      if (bentuk === 'terpisah') {
        try {
          try { await sock.sendPresenceUpdate('composing', jid) } catch {}
          const ai = await tanyaAI(Number(process.env.CAM_AI_MS) || 15000)
          teks = ai || fb.teks
          sumber = ai ? 'ai' : (fb.sumber || '-')
          if (teks) {
            if (!ai) await new Promise((ok) => setTimeout(ok, 1200 + Math.random() * 1800))
            await sock.sendMessage(jid, { text: teks })
          }
        } catch (e) {
          console.error('cam: komentar gagal', e.message)
        }
      }
    }
    console.log('cam: terkirim', 'bentuk=' + bentuk, 'sumber=' + sumber)
  } catch (e) {
    console.error('cam:', e.kind || '-', e.message)
    try { await reply(wording(e)) } catch {}
  } finally {
    if (file) await cleanupPhoto(file)
  }
}

export async function handleCam(c) {
  if (process.env.CAMERA !== 'on') return false
  const { m, text, sender, isOwner, owner, reply, allow, normalize } = c
  if (!CMD_RE.test(text)) return false
  const ownerHere =
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  if (!ownerHere) {
    await denyNotOwner({ sender, reply, allow })
    return true
  }
  run(c).catch((e) => console.error('cam:', e.message))
  return true
}
