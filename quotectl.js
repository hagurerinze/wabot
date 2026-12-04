// kapan Yuri boleh quote-reply
// private: tidak pernah. grup: quote, kecuali orangnya lagi ngetes (spam)
const hits = new Map()
const WINDOW_MS = Number(process.env.QUOTE_WINDOW_MS) || 20000
const LIMIT = Number(process.env.QUOTE_LIMIT) || 4

export function noteMsg(jid, sender) {
  const k = `${jid}|${sender}`
  const now = Date.now()
  const arr = (hits.get(k) || []).filter((t) => now - t < WINDOW_MS)
  arr.push(now)
  hits.set(k, arr)
  if (hits.size > 500) {
    for (const [key, v] of hits) {
      if (!v.length || now - v[v.length - 1] > WINDOW_MS) hits.delete(key)
    }
  }
}

export function shouldQuote(jid, sender) {
  if (!jid.endsWith('@g.us')) return false
  const now = Date.now()
  const arr = (hits.get(`${jid}|${sender}`) || []).filter((t) => now - t < WINDOW_MS)
  const ok = arr.length < LIMIT
  if (!ok) console.log('quote: dilepas, spam dari', sender)
  return ok
}
