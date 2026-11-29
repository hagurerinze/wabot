import fs from 'node:fs'
process.env.DL_SAVE_DIR = new URL('./downloads/tes-save', import.meta.url).pathname
const dl = await import('./dl.js')
const ok = (n, c) => console.log(c ? 'OK   ' : 'GAGAL', n)
const ID = 'jNQXAC9IVRw'
const bagus = [
  'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  'https://youtu.be/jNQXAC9IVRw?si=abc',
  'https://music.youtube.com/watch?v=jNQXAC9IVRw&list=RDAMVMjNQXAC9IVRw',
  'https://m.youtube.com/shorts/jNQXAC9IVRw',
]
const buruk = [
  'http://www.youtube.com/watch?v=jNQXAC9IVRw',
  'https://youtube.com.evil.com/watch?v=jNQXAC9IVRw',
  'https://evil.com/watch?v=jNQXAC9IVRw',
  'https://www.youtube.com/watch?v=pendek',
  'https://www.youtube.com/playlist?list=PL123',
  'https://www.youtube.com/watch?v=jNQXAC9IVRw;rm -rf ~',
  'file:///etc/passwd',
  'bukan link',
]
for (const u of bagus) ok('terima ' + u, dl.parseYoutubeUrl(u)?.id === ID)
for (const u of buruk) ok('tolak  ' + u, dl.parseYoutubeUrl(u) === null)
try {
  await dl.fetchAudio(ID, { maxSeconds: 5 })
  ok('batas durasi', false)
} catch (e) {
  ok('batas durasi', e.code === 'TOO_LONG')
}
const r = await dl.fetchAudio(ID, { maxSeconds: 60 })
console.log(r)
ok('file ada dan m4a', fs.existsSync(r.file) && r.file.endsWith('.m4a'))
const dest = dl.saveToLaptop(r.file, r.title, r.id)
ok('tersimpan, file kerja pindah', fs.existsSync(dest) && fs.existsSync(r.file) === false)
console.log('disimpan di', dest)
const slow = () => new Promise((res) => setTimeout(() => res('ok'), 100))
const hasil = await Promise.allSettled([1, 2, 3, 4, 5].map(() => dl.enqueue(slow)))
console.log(hasil.map((h) => (h.status === 'fulfilled' ? 'jalan' : h.reason.code)).join(' '))
