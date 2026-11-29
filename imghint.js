// imghint.js: petunjuk singkat isi gambar untuk riwayat
const MAX = 60

function cleanHint(s) {
  return String(s || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX)
    .trim()
}

// Buang SEMUA penanda [[GAMBAR: ...]] (juga yang terpotong), ambil yang terakhir sebagai petunjuk
export function extractImageHint(text) {
  const src = String(text || '')
  const re = /\[\[\s*GAMBAR\s*:([\s\S]*?)\]\]/gi
  let hint = ''
  let m
  while ((m = re.exec(src)) !== null) hint = m[1]
  const clean = src
    .replace(re, '')
    .replace(/\[\[\s*GAMBAR\s*:[^\]]*$/i, '')
    .trimEnd()
  return { text: clean, hint: cleanHint(hint) }
}

export const IMG_HINT_RULE =
  'Pesan ini memuat gambar. Setelah jawabanmu, tambahkan satu baris terakhir persis dengan format:\n' +
  '[[GAMBAR: petunjuk]]\n' +
  'Aturan petunjuk: pendek (sekitar 60 huruf), gambaran umum isi gambar (contoh: kucing tidur, Patrick melamun), ' +
  'jangan menyalin tulisan di gambar, jangan menyebut nama orang dari wajah (karakter kartun boleh), ' +
  'jangan pakai tanda kurung siku. Baris ini tidak ditampilkan ke pengguna.'
