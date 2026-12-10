// groupallow.js: daftar grup yang diizinkan (GROUP_ALLOW di .env, dipisah koma)
// Dipasang sebagai shouldIgnoreJid di Baileys: pesan dari grup di luar daftar dibuang
// sebelum didekripsi, jadi antrean setelah laptop mati lama jauh lebih pendek.
// Kosong = tidak aktif (semua grup diproses seperti biasa).
// DM, status, dan JID lain tidak disentuh, hanya yang berakhiran @g.us.
let allow = null
const ignored = new Map()
let total = 0

function load() {
  const raw = String(process.env.GROUP_ALLOW || '')
  allow = new Set(raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))
  console.log('groupallow:', allow.size ? `aktif, ${allow.size} grup diizinkan` : 'mati (GROUP_ALLOW kosong)')
}

export function shouldIgnoreJid(jid) {
  if (!allow) load()
  if (!allow.size) return false
  if (typeof jid !== 'string' || !jid.endsWith('@g.us')) return false
  if (allow.has(jid)) return false
  total++
  ignored.set(jid, (ignored.get(jid) || 0) + 1)
  if (total === 1 || total % 250 === 0) {
    const top = [...ignored.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([j, n]) => `${n}x ${j}`)
      .join(', ')
    console.log('groupallow: diabaikan', total, 'node | teratas:', top)
  }
  return true
}
