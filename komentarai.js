// komentarai.js: komentar AI untuk foto !cam (AI melihat fotonya). Aktif kalau CAM_AI=on.
// Foto dikirim ke Gemini. Kalau gagal atau telat, hasilnya '' dan pemanggil memakai kalimat cadangan.
import { promises as fs } from 'node:fs'
import { prosesBalasan } from './lokasi.js'

const MAKS_PANJANG = 200

export async function komentarAI({ askGemini, getSelfNotes, file, label, sumber, totalMs }) {
  if (process.env.CAM_AI !== 'on' || typeof askGemini !== 'function') return ''
  try {
    const buf = await fs.readFile(file)
    const image = { mime: 'image/jpeg', data: buf.toString('base64') }
    const lokasi = label
      ? `Petunjuk lokasi dari sistem (bisa keliru): ${label}${sumber === 'wifi' ? ', dari WiFi' : ''}.`
      : 'Lokasi Hagure belum diketahui.'
    const prompt =
      `Hagure baru saja menyuruhmu lewat WhatsApp memotret dengan kamera laptopnya, dan foto itu sedang kamu kirim sekarang. ${lokasi} ` +
      'Komentari fotonya dengan gayamu sendiri, satu kalimat pendek soal suasana atau tempatnya. ' +
      'Orang di foto kemungkinan Hagure sendiri. Jangan menyebut ciri atau identitas orang lain yang terlihat, ' +
      'jangan membaca tulisan atau layar yang terlihat, jangan memakai [next], dan jangan menolak atau bilang tidak bisa melihat.'
    let notes = ''
    try { notes = getSelfNotes().body } catch {}
    const ans = await askGemini([{ role: 'user', content: prompt }], image, 'Hagure (pemilikmu)', '', [], notes, { totalMs })
    const t = prosesBalasan(false, String(ans || '')).replace(/\s*\[next\]\s*/gi, ' ').trim()
    if (!t || t.length > MAKS_PANJANG) return ''
    return t
  } catch (e) {
    console.error('cam ai:', e.message)
    return ''
  }
}
