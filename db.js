try { process.loadEnvFile(new URL('./.env', import.meta.url)) } catch {}
export const BOT_NAME = process.env.BOT_NAME
if (BOT_NAME === undefined) throw new Error('BOT_NAME belum diisi di .env')
import Database from 'better-sqlite3'

const db = new Database('bot.db')
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_ts ON messages(chat, ts);
`)

const insert = db.prepare(
  'INSERT INTO messages (chat, role, content, ts) VALUES (?, ?, ?, ?)'
)
const recent = db.prepare(
  'SELECT role, content FROM messages WHERE chat = ? ORDER BY id DESC LIMIT ?'
)
const clear = db.prepare('DELETE FROM messages WHERE chat = ?')

export function saveMessage(chat, role, content) {
  insert.run(chat, role, content, Date.now())
}

export function getHistory(chat, limit = 10) {
  return recent.all(chat, limit).reverse()
}

export function clearHistory(chat) {
  clear.run(chat)
  clearSum.run(chat)
  clearArchive(chat)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS summaries (
    chat TEXT PRIMARY KEY,
    summary TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
`)
const countStmt = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat = ?')
const oldestStmt = db.prepare(
  'SELECT id, role, content, ts FROM messages WHERE chat = ? ORDER BY id ASC LIMIT ?'
)
const delIdStmt = db.prepare('DELETE FROM messages WHERE id = ?')
const getSum = db.prepare('SELECT summary FROM summaries WHERE chat = ?')
const putSum = db.prepare(
  'INSERT INTO summaries (chat, summary, ts) VALUES (?, ?, ?) ' +
  'ON CONFLICT(chat) DO UPDATE SET summary = excluded.summary, ts = excluded.ts'
)
const clearSum = db.prepare('DELETE FROM summaries WHERE chat = ?')

export function countMessages(chat) {
  return countStmt.get(chat).n
}
export function getOldest(chat, n) {
  return oldestStmt.all(chat, n)
}
db.exec(`
  CREATE TABLE IF NOT EXISTS messages_archive (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    orig_id INTEGER,
    chat TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    ts INTEGER NOT NULL,
    archived_ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_arch_chat_ts ON messages_archive(chat, ts);
  CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat TEXT NOT NULL,
    text TEXT NOT NULL,
    tags TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'episode',
    ts_from INTEGER,
    ts_to INTEGER NOT NULL,
    created_ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ep_chat ON episodes(chat, ts_to);
  CREATE VIRTUAL TABLE IF NOT EXISTS episodes_fts USING fts5(text, tags, tokenize = 'unicode61 remove_diacritics 2');
`)
// ringkasan yang sudah ada disalin sekali jadi kartu pertama
if (db.pragma('user_version', { simple: true }) < 1) {
  db.exec(`
    INSERT INTO episodes (chat, text, kind, ts_to, created_ts)
      SELECT chat, summary, 'ringkasan-lama', ts, ts FROM summaries;
    INSERT INTO episodes_fts (rowid, text, tags)
      SELECT id, text, tags FROM episodes WHERE id NOT IN (SELECT rowid FROM episodes_fts);
  `)
  db.pragma('user_version = 1')
}
const archiveStmt = db.prepare(
  'INSERT INTO messages_archive (orig_id, chat, role, content, ts, archived_ts) ' +
  'SELECT id, chat, role, content, ts, ? FROM messages WHERE id = ?'
)
const archiveAndDelete = db.transaction((list) => {
  const now = Date.now()
  for (const id of list) {
    archiveStmt.run(now, id)
    delIdStmt.run(id)
  }
})
const delArchStmt = db.prepare('DELETE FROM messages_archive WHERE chat = ?')
const delEpFtsStmt = db.prepare('DELETE FROM episodes_fts WHERE rowid IN (SELECT id FROM episodes WHERE chat = ?)')
const delEpStmt = db.prepare('DELETE FROM episodes WHERE chat = ?')
const clearArchiveTx = db.transaction((chat) => {
  delEpFtsStmt.run(chat)
  delEpStmt.run(chat)
  delArchStmt.run(chat)
})
function clearArchive(chat) {
  clearArchiveTx(chat)
}
export function deleteMessages(ids) {
  archiveAndDelete(ids)
}

const epExists = db.prepare("SELECT 1 FROM episodes WHERE chat = ? AND kind = 'episode' AND ts_to = ?")
const epInsert = db.prepare(
  'INSERT INTO episodes (chat, text, tags, kind, ts_from, ts_to, created_ts) VALUES (?, ?, ?, ?, ?, ?, ?)'
)
const epFtsInsert = db.prepare('INSERT INTO episodes_fts (rowid, text, tags) VALUES (?, ?, ?)')
const addEpisodeTx = db.transaction((chat, text, tags, tsFrom, tsTo) => {
  if (epExists.get(chat, tsTo)) return false
  const r = epInsert.run(chat, text, tags, 'episode', tsFrom ?? null, tsTo, Date.now())
  epFtsInsert.run(r.lastInsertRowid, text, tags)
  return true
})
export function addEpisode(chat, text, tags, tsFrom, tsTo) {
  return addEpisodeTx(chat, text, tags || '', tsFrom, tsTo || Date.now())
}

const STOP_WORDS = new Set(
  ('yang dan itu ini aku kamu saya gue gua lu lo yuri yurishy apa kok dong donk deh sih nih tuh dengan untuk dari pada ' +
    'ada adalah atau juga sudah udah belum tidak nggak gak bisa mau lagi kalau kalo jadi karena tapi tolong coba lalu ' +
    'terus sama bukan aja saja banget sekali dulu tadi nanti besok kemarin gimana bagaimana kenapa siapa kapan dimana').split(' ')
)
const findEpStmt = db.prepare(
  'SELECT e.id, e.text, e.ts_to FROM episodes_fts f JOIN episodes e ON e.id = f.rowid ' +
  'WHERE episodes_fts MATCH ? AND e.chat = ? ORDER BY bm25(episodes_fts) LIMIT ?'
)
export function findEpisodes(chat, query, limit = 3) {
  const words = [...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])]
    .filter((w) => !STOP_WORDS.has(w))
    .slice(0, 8)
  if (words.length === 0) return []
  const q = words.map((w) => (w.length >= 4 ? `"${w}"*` : `"${w}"`)).join(' OR ')
  try {
    return findEpStmt.all(q, chat, limit)
  } catch (e) {
    return []
  }
}
export function getSummary(chat) {
  return getSum.get(chat)?.summary || ''
}
export function saveSummary(chat, summary) {
  putSum.run(chat, summary, Date.now())
}

db.exec(`
  CREATE TABLE IF NOT EXISTS facts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person TEXT NOT NULL,
    fact TEXT NOT NULL,
    ts INTEGER NOT NULL,
    UNIQUE(person, fact)
  );
`)
const factCols = db.prepare('PRAGMA table_info(facts)').all().map((c) => c.name)
if (factCols.includes('archived') === false) db.exec('ALTER TABLE facts ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
const getFactsStmt = db.prepare('SELECT fact FROM facts WHERE person = ? AND archived = 0 ORDER BY id DESC LIMIT ?')
const addFactStmt = db.prepare('INSERT OR IGNORE INTO facts (person, fact, ts) VALUES (?, ?, ?)')
const trimFactsStmt = db.prepare(
  'UPDATE facts SET archived = 1 WHERE person = ? AND archived = 0 AND id NOT IN ' +
  '(SELECT id FROM facts WHERE person = ? AND archived = 0 ORDER BY id DESC LIMIT ?)'
)
const delFactsStmt = db.prepare('DELETE FROM facts WHERE person = ?')

export const FACT_MAX = 50
export function getFacts(person, limit = FACT_MAX) {
  return getFactsStmt.all(person, limit).map((r) => r.fact).reverse()
}
export function addFacts(person, facts) {
  for (const f of facts) addFactStmt.run(person, f, Date.now())
  trimFactsStmt.run(person, person, FACT_MAX)
}
export function deleteFacts(person) {
  delFactsStmt.run(person)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS self_notes (
    version INTEGER PRIMARY KEY AUTOINCREMENT,
    body TEXT NOT NULL,
    reason TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'baru',
    ts INTEGER NOT NULL
  );
`)
const propCols = db.prepare('PRAGMA table_info(proposals)').all().map((c) => c.name)
if (propCols.includes('reason') === false) db.exec('ALTER TABLE proposals ADD COLUMN reason TEXT')
if (propCols.includes('decided_ts') === false) db.exec('ALTER TABLE proposals ADD COLUMN decided_ts INTEGER')
const latestNotes = db.prepare('SELECT version, body, reason, ts FROM self_notes ORDER BY version DESC LIMIT 1')
const addNotes = db.prepare('INSERT INTO self_notes (body, reason, ts) VALUES (?, ?, ?)')
db.exec(
  'CREATE TABLE IF NOT EXISTS self_notes_archive (' +
    'version INTEGER PRIMARY KEY, body TEXT NOT NULL, reason TEXT, ts INTEGER NOT NULL, archived_ts INTEGER NOT NULL)'
)
const NOTES_MAX = 50
const NOTES_KEEP = 10
const countNotes = db.prepare('SELECT COUNT(*) AS n FROM self_notes')
const archiveNotes = db.prepare(
  'INSERT OR IGNORE INTO self_notes_archive (version, body, reason, ts, archived_ts) ' +
    'SELECT version, body, reason, ts, ? FROM self_notes WHERE version NOT IN ' +
    '(SELECT version FROM self_notes ORDER BY version DESC LIMIT ?)'
)
const trimNotes = db.prepare(
  'DELETE FROM self_notes WHERE version NOT IN (SELECT version FROM self_notes ORDER BY version DESC LIMIT ?)'
)
const addProp = db.prepare('INSERT OR IGNORE INTO proposals (text, ts) VALUES (?, ?)')
const newProps = db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'baru'")

export function getSelfNotes() {
  return latestNotes.get() || { version: 0, body: '', reason: '', ts: 0 }
}
export function saveSelfNotes(body, reason) {
  addNotes.run(body, reason, Date.now())
  if (countNotes.get().n >= NOTES_MAX) {
    db.exec('BEGIN')
    try {
      archiveNotes.run(Date.now(), NOTES_KEEP)
      trimNotes.run(NOTES_KEEP)
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
}
const decidedProps = db.prepare(
  "SELECT text, status, reason FROM proposals WHERE status IN ('selesai', 'ditolak') ORDER BY COALESCE(decided_ts, ts) DESC LIMIT 40"
)
const waitingProps = db.prepare("SELECT text FROM proposals WHERE status = 'baru' ORDER BY id")
export function getProposalDecisions() {
  return { decided: decidedProps.all(), pending: waitingProps.all() }
}
export function addProposals(list) {
  for (const t of list) {
    if (newProps.get().n >= 20) break
    addProp.run(t, Date.now())
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person TEXT NOT NULL,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL,
    done_ts INTEGER
  );
`)
const addTodoStmt = db.prepare('INSERT INTO todos (person, text, ts) VALUES (?, ?, ?)')
const openTodosStmt = db.prepare('SELECT id, text FROM todos WHERE person = ? AND done = 0 ORDER BY id')
const doneTodoStmt = db.prepare('UPDATE todos SET done = 1, done_ts = ? WHERE id = ?')
const delTodoStmt = db.prepare('DELETE FROM todos WHERE id = ?')
export const TODO_MAX = 200

export function addTodo(person, text) {
  if (openTodosStmt.all(person).length >= TODO_MAX) return false
  addTodoStmt.run(person, text, Date.now())
  return true
}
export function listTodos(person) {
  return openTodosStmt.all(person)
}
export function finishTodo(person, n) {
  const row = openTodosStmt.all(person)[n - 1]
  if (!row) return null
  doneTodoStmt.run(Date.now(), row.id)
  return row.text
}
export function removeTodo(person, n) {
  const row = openTodosStmt.all(person)[n - 1]
  if (!row) return null
  delTodoStmt.run(row.id)
  return row.text
}

export function addTodos(person, items) {
  const open = openTodosStmt.all(person)
  const have = new Set(open.map((x) => x.text.toLowerCase()))
  let added = 0
  let dup = 0
  let full = 0
  for (const t of items) {
    if (have.has(t.toLowerCase())) {
      dup++
    } else if (open.length + added >= TODO_MAX) {
      full++
    } else {
      addTodoStmt.run(person, t, Date.now())
      have.add(t.toLowerCase())
      added++
    }
  }
  return { added, dup, full, total: open.length + added }
}
function pickTodos(person, nums) {
  const open = openTodosStmt.all(person)
  const rows = []
  for (const n of new Set(nums)) {
    const row = open[n - 1]
    if (row) rows.push(row)
  }
  return rows
}
export function finishTodos(person, nums) {
  const rows = pickTodos(person, nums)
  const now = Date.now()
  for (const r of rows) doneTodoStmt.run(now, r.id)
  return rows.map((r) => r.text)
}
export function removeTodos(person, nums) {
  const rows = pickTodos(person, nums)
  for (const r of rows) delTodoStmt.run(r.id)
  return rows.map((r) => r.text)
}
export function clearTodos(person) {
  db.prepare('DELETE FROM todos WHERE person = ?').run(person)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS sent_msgs (
    id TEXT PRIMARY KEY,
    chat TEXT NOT NULL,
    to_sender TEXT NOT NULL,
    to_name TEXT NOT NULL,
    question TEXT,
    ts INTEGER NOT NULL
  );
`)
const insSent = db.prepare(
  'INSERT OR REPLACE INTO sent_msgs (id, chat, to_sender, to_name, question, ts) VALUES (?, ?, ?, ?, ?, ?)'
)
const getSent = db.prepare('SELECT to_sender, to_name, question FROM sent_msgs WHERE id = ?')
const pruneSent = db.prepare('DELETE FROM sent_msgs WHERE ts < ?')

export function saveSent(ids, chat, toSender, toName, question) {
  const now = Date.now()
  for (const id of ids || []) insSent.run(String(id), chat, toSender, toName, question || '', now)
  pruneSent.run(now - 7 * 24 * 3600 * 1000)
}

export function findSent(id) {
  return getSent.get(String(id)) || null
}

db.exec(`
  CREATE TABLE IF NOT EXISTS groups_cache (
    jid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL,
    text TEXT NOT NULL,
    ts INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT
  );
`)
const delGroups = db.prepare('DELETE FROM groups_cache')
const insGroup = db.prepare('INSERT OR REPLACE INTO groups_cache (jid, name, ts) VALUES (?, ?, ?)')
const allGroups = db.prepare('SELECT jid, name FROM groups_cache ORDER BY name COLLATE NOCASE')
const insOut = db.prepare('INSERT INTO outbox (jid, text, ts) VALUES (?, ?, ?)')
const pendOut = db.prepare("SELECT id, jid, text, attempts FROM outbox WHERE status = 'pending' ORDER BY id LIMIT 10")
const pruneOut = db.prepare("DELETE FROM outbox WHERE status != 'pending' AND ts < ?")
const markOut = db.prepare('UPDATE outbox SET status = ?, attempts = attempts + 1, error = ? WHERE id = ?')

export const saveGroups = db.transaction((list) => {
  delGroups.run()
  const now = Date.now()
  for (const g of list) insGroup.run(g.jid, String(g.name).slice(0, 120), now)
})

export function listGroups() {
  return allGroups.all()
}

export function queueOutbox(jid, text) {
  return insOut.run(jid, String(text).slice(0, 1000), Date.now()).lastInsertRowid
}

export function pendingOutbox() {
  pruneOut.run(Date.now() - 24 * 3600 * 1000)
  return pendOut.all()
}

export function markOutbox(id, status, error) {
  markOut.run(status, error ? String(error).slice(0, 200) : null, id)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS contact_names (
    jid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
`)
const insName = db.prepare('INSERT OR REPLACE INTO contact_names (jid, name, ts) VALUES (?, ?, ?)')
const getNameRow = db.prepare('SELECT name, ts FROM contact_names WHERE jid = ?')
db.prepare('DELETE FROM contact_names WHERE ts < ?').run(Date.now() - 90 * 24 * 3600 * 1000)

export function saveName(jids, name) {
  const now = Date.now()
  const nm = String(name).slice(0, 60)
  for (const j of jids) {
    const row = getNameRow.get(j)
    if (row && row.name === nm && now - row.ts < 24 * 3600 * 1000) continue
    insName.run(j, nm, now)
  }
}

export function getNames(jids) {
  const out = new Map()
  for (const j of jids) {
    const row = getNameRow.get(j)
    if (row) out.set(j, row.name)
  }
  return out
}

// jeda chat: kapan tiap orang terakhir chat (hanya waktu, tanpa isi pesan)
db.exec(`
  CREATE TABLE IF NOT EXISTS last_seen (
    chat TEXT PRIMARY KEY,
    ts INTEGER NOT NULL
  );
`)
if (db.prepare('SELECT COUNT(*) AS c FROM last_seen').get().c === 0) {
  db.exec('INSERT OR IGNORE INTO last_seen (chat, ts) SELECT chat, MAX(ts) FROM messages GROUP BY chat')
}
const getSeen = db.prepare('SELECT ts FROM last_seen WHERE chat = ?')
const putSeen = db.prepare(
  'INSERT INTO last_seen (chat, ts) VALUES (?, ?) ON CONFLICT(chat) DO UPDATE SET ts = excluded.ts WHERE excluded.ts > last_seen.ts'
)

// baca waktu sebelumnya, baru timpa; urutan ini dikunci di sini
export function touchLastSeen(chat, tsMs) {
  const row = getSeen.get(chat)
  putSeen.run(chat, tsMs)
  return row ? row.ts : null
}

export function noteSeen(chat, tsMs) {
  putSeen.run(chat, tsMs)
}

const gapEnv = (name, def) => {
  const v = process.env[name]
  return v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : def
}

export function gapInfo(prevMs, isGroup) {
  if (!prevMs) return null
  const days = isGroup ? gapEnv('GAP_GROUP_DAYS', 7) : gapEnv('GAP_DM_DAYS', 3)
  if (!(days > 0)) return null
  const gap = Date.now() - prevMs
  if (gap < days * 86400000) return null
  const worryDays = gapEnv('GAP_WORRY_DAYS', 14)
  const worry = worryDays > 0 && gap >= worryDays * 86400000
  const d = Math.round(gap / 86400000)
  const label = d >= 1 ? d + ' hari' : gap >= 3600000 ? Math.round(gap / 3600000) + ' jam' : Math.max(1, Math.round(gap / 60000)) + ' menit'
  console.log('jeda chat:', label, isGroup ? '(grup)' : '(privat)', worry ? '(khawatir)' : '')
  return { label, worry, group: isGroup }
}

// catatan grup: 15 pesan terakhir per grup, dan potongan @all
db.exec(`
  CREATE TABLE IF NOT EXISTS group_recent (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grup TEXT NOT NULL,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gr_grup ON group_recent(grup, id);
  CREATE TABLE IF NOT EXISTS group_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grup TEXT NOT NULL,
    caller TEXT NOT NULL,
    context TEXT NOT NULL,
    answer TEXT NOT NULL,
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gt_grup ON group_tags(grup, id);
  CREATE TABLE IF NOT EXISTS group_tag_msgs (
    msg_id TEXT PRIMARY KEY,
    tag_id INTEGER NOT NULL
  );
`)
const grInsert = db.prepare('INSERT INTO group_recent (grup, name, text, ts) VALUES (?, ?, ?, ?)')
const grPrune = db.prepare(
  'DELETE FROM group_recent WHERE grup = ? AND id NOT IN (SELECT id FROM group_recent WHERE grup = ? ORDER BY id DESC LIMIT 15)'
)
const grList = db.prepare(
  'SELECT name, text FROM (SELECT id, name, text FROM group_recent WHERE grup = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC'
)
export function recordGroupMsg(grup, name, text) {
  grInsert.run(grup, name, text, Date.now())
  grPrune.run(grup, grup)
}
export function getGroupRecent(grup, n = 15) {
  return grList.all(grup, n)
}

const gtInsert = db.prepare('INSERT INTO group_tags (grup, caller, context, answer, ts) VALUES (?, ?, ?, ?, ?)')
const gtMsg = db.prepare('INSERT OR REPLACE INTO group_tag_msgs (msg_id, tag_id) VALUES (?, ?)')
const gtPrune = db.prepare(
  'DELETE FROM group_tags WHERE grup = ? AND id NOT IN (SELECT id FROM group_tags WHERE grup = ? ORDER BY id DESC LIMIT 30)'
)
const gtOrphans = db.prepare('DELETE FROM group_tag_msgs WHERE tag_id NOT IN (SELECT id FROM group_tags)')
const gtLast = db.prepare('SELECT caller, context, answer, ts FROM group_tags WHERE grup = ? ORDER BY id DESC LIMIT ?')
const gtByMsg = db.prepare(
  'SELECT t.caller, t.context, t.answer FROM group_tag_msgs g JOIN group_tags t ON t.id = g.tag_id WHERE g.msg_id = ?'
)
export function saveGroupTag(grup, caller, context, answer, msgIds) {
  const r = gtInsert.run(grup, caller, context, answer, Date.now())
  for (const id of msgIds || []) gtMsg.run(String(id), r.lastInsertRowid)
  gtPrune.run(grup, grup)
  gtOrphans.run()
}
export function getGroupTags(grup, n = 3) {
  return gtLast.all(grup, n).reverse()
}
export function findGroupTagByMsg(msgId) {
  return gtByMsg.get(String(msgId)) || null
}
