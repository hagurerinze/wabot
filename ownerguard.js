// ownerguard.js: balasan untuk non-owner dengan batas laju
// 1) percobaan pertama dalam semenit: "khusus owner"
// 2) percobaan kedua di menit yang sama: satu sindiran, sekali saja
// 3) sisanya diam
export async function denyNotOwner({ sender, reply, allow }) {
  if (allow(`deny:${sender}`, 1, 60000)) {
    await reply('Command ini khusus owner.')
    return
  }
  if (allow(`denywarn:${sender}`, 1, 60000)) {
    await reply('1 menit 1 perintah, laptopku uzur tau.')
  }
}
