// Service worker — ให้แอปเปิดเร็วแบบแอปมือถือ: ไฟล์โปรแกรม/ฟอนต์/ไอคอนเก็บไว้ในเครื่อง ไม่ต้องโหลดใหม่ทุกครั้ง
// ข้อมูลจาก Supabase ไม่ผ่านตรงนี้เลย (คนละโดเมน ไม่ match เงื่อนไขด้านล่าง) จึงสดเสมอและไม่ค้างในเครื่อง
// ponytail: เขียนเองแทน Workbox — แคชเดียว จำกัดจำนวนไฟล์ ลบไฟล์เก่าสุดก่อน (ไฟล์ /assets/ มี hash ในชื่อ
// deploy ใหม่ก็ได้ชื่อใหม่ ของเก่าค้างแค่จนกว่าจะถูกดันออก) เปลี่ยน CACHE เมื่ออยากล้างทั้งหมด (เช่นเปลี่ยนโลโก้)
const CACHE = 'app-v2' // v1 อาจเก็บไฟล์ที่ไม่ใช่หน้าเว็บไว้เป็น '/' (ดูเงื่อนไข text/html ด้านล่าง) — ล้างทิ้ง
const MAX_ENTRIES = 80

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
)

async function put(key, res) {
  const c = await caches.open(CACHE)
  await c.put(key, res)
  const keys = await c.keys()
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((k) => c.delete(k)))
}

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // ไฟล์ดาวน์โหลด (APK) ไม่ผ่าน service worker เลย
  if (url.pathname.startsWith('/download/')) return

  // หน้าเว็บ (index.html): เอาจากเน็ตก่อนเพื่อให้ได้เวอร์ชันล่าสุดหลัง deploy ทันที
  // เน็ตช้าเกิน 3 วิหรือไม่มีเน็ต ใช้ฉบับในเครื่องไปก่อน
  if (req.mode === 'navigate' && url.origin === location.origin) {
    e.respondWith(
      (async () => {
        const net = fetch(req).then((res) => {
          // เก็บเฉพาะหน้าเว็บจริง — เปิดไฟล์อื่นจากแถบที่อยู่ (เช่น .json) ก็นับเป็น navigate เหมือนกัน
          if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) put('/', res.clone())
          return res
        })
        try {
          const res = await Promise.race([net, new Promise((r) => setTimeout(r, 3000))])
          if (res) return res
        } catch {
          /* ไม่มีเน็ต — ใช้ฉบับในเครื่อง */
        }
        // เปิดจากแคชของเวอร์ชันนี้เท่านั้น (caches.match ค้นทุกแคชรวมของเก่าที่อาจเสีย)
        const cached = await (await caches.open(CACHE)).match('/')
        return cached || net
      })(),
    )
    return
  }

  // ไฟล์ที่เนื้อหาไม่เปลี่ยน (ชื่อมี hash) ฟอนต์ และไอคอน — ใช้ของในเครื่องก่อน
  const cacheFirst =
    (url.origin === location.origin &&
      (url.pathname.startsWith('/assets/') || /\.(png|ico)$/.test(url.pathname))) ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  if (!cacheFirst) return
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === 'opaque') put(req, res.clone())
          return res
        }),
    ),
  )
})
