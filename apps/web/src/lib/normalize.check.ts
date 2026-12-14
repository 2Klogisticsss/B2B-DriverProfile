// ponytail: เช็คแบบรันมือ ไม่มีเฟรมเวิร์กเทสต์ — `npx tsx src/lib/normalize.check.ts`
import { normDate } from './normalize'

const cases: [unknown, string | null][] = [
  ['05/09/2026', '2026-09-05'], // วัน/เดือน แบบไทย ห้ามกลายเป็น 9 พ.ค.
  ['05/09/2569', '2026-09-05'], // พ.ศ.
  ['05/09/2026 08:30', '2026-09-05'], // มีเวลาต่อท้าย
  ['2026/05/09 14:30', '2026-05-09'], // บ่ายแล้วห้ามปัดเป็นวันถัดไป
  ['2026-05-09 00:00:00', '2026-05-09'],
  [46151, '2026-05-09'], // serial ของ Excel
  [244478, '2026-05-09'], // serial ที่ปีเป็น พ.ศ.
  ['31/02/2026', null],
  ['', null],
]
const bad = cases.filter(([i, want]) => normDate(i) !== want)
if (bad.length) throw new Error('normDate: ' + bad.map(([i]) => `${String(i)} -> ${normDate(i)}`).join(', '))
console.log('normDate ok')
