// ls.js: !ls / !tree [saved|downloads] dikirim ke chat (khusus owner)
import { readdir, stat } from 'fs/promises'
import { homedir } from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import { denyNotOwner } from './ownerguard.js'

// hanya folder di daftar ini yang boleh dilihat
const ROOTS = {
  saved: path.join(path.dirname(fileURLToPath(import.meta.url)), 'saved'),
  downloads: path.join(homedir(), 'Downloads')
}
const MAX_LINES = 50

const clean = (n) => {
  const s = n.replace(/[\x00-\x1f\x7f]/g, '?')
  return s.length > 80 ? s.slice(0, 77) + '...' : s
}

// yang terbaru di atas; file tersembunyi dan symlink dilewati
async function list(dir) {
  const out = []
  for (const d of await readdir(dir, { withFileTypes: true })) {
    if (d.name.startsWith('.') || d.isSymbolicLink()) continue
    const t = await stat(path.join(dir, d.name)).then((s) => s.mtimeMs, () => 0)
    out.push({ name: d.name, dir: d.isDirectory(), t })
  }
  return out.sort((a, b) => b.t - a.t)
}

async function render(label, root, tree) {
  const top = await list(root)
  const lines = []
  for (const e of top) {
    lines.push(clean(e.name) + (e.dir ? '/' : ''))
    if (!tree || !e.dir) continue
    const kids = await list(path.join(root, e.name)).catch(() => [])
    for (const k of kids) lines.push('  ' + clean(k.name) + (k.dir ? '/' : ''))
  }
  if (!lines.length) return `${label}/ kosong.`
  const more = lines.length - MAX_LINES
  const body = lines.slice(0, MAX_LINES).join('\n')
  return `${label}/ (${top.length} item)\n${body}` + (more > 0 ? `\n... dan ${more} lagi` : '')
}

// true = pesan ini sudah ditangani di sini
export async function handleLs(c) {
  if (process.env.LS !== 'on') return false
  const { m, text, jid, sender, isOwner, owner, reply, allow, normalize, isMentioned, isReplyToBot, me } = c

  let said = text.replace(/^!ai\s+/, '')
  for (const id of me) {
    const num = id.split('@')[0].split(':')[0]
    said = said.replace(new RegExp(`^\\s*@${num}\\s*`), '').replace(new RegExp(`\\s*@${num}\\s*$`), '')
  }
  const hit = said.match(/^\s*!(ls|tree)(?:\s+|$)/i)
  if (!hit) return false

  // di grup wajib tag bot atau reply pesan bot
  if (jid.endsWith('@g.us') && !isMentioned && !isReplyToBot) return true
  const ownerHere =
    Boolean(isOwner) ||
    Boolean(owner && [m.key.participantAlt, m.key.remoteJidAlt].filter(Boolean).map(normalize).includes(owner))
  if (!ownerHere) {
    await denyNotOwner({ sender, reply, allow })
    return true
  }

  const label = said.slice(hit[0].length).trim().toLowerCase().replace(/\/$/, '') || 'saved'
  if (!Object.hasOwn(ROOTS, label)) {
    await reply('Cuma bisa saved atau downloads.')
    return true
  }
  try {
    await reply(await render(label, ROOTS[label], hit[1].toLowerCase() === 'tree'))
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('ls:', e.code || e.message)
    await reply(e.code === 'ENOENT' ? `Folder ${label} belum ada.` : 'Gagal baca folder.')
  }
  return true
}
