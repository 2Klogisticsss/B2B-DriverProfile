/**
 * หาบัตร (สี่เหลี่ยมสัดส่วน ID-1) ในรูปถ่าย — ไม่ใช้ไลบรารี:
 *   1) ทิศของขอบทั้งรูป (Sobel) → มุมเอียงที่น่าจะเป็น (ขอบบัตร/ตัวหนังสือบนบัตรเอียงเท่ากัน)
 *   2) หมุนรูปให้ตรงตามแต่ละมุม → หาเส้นแนวตั้ง/แนวนอนที่เด่น
 *   3) ลองทุกคู่เส้นที่ได้สัดส่วนบัตร เลือกกรอบที่ "มีขอบจริงครบทั้ง 4 ด้าน" มากที่สุด
 *   4) ขัดมุม/แนวขอบละเอียดบนรูปเดิม แล้วหากรอบซ้ำที่มุมนั้น
 * ผลเป็นแค่ข้อเสนอให้คนตรวจในหน้าต่างครอป ไม่บันทึกเอง
 * วัดกับรูปจำลอง 600 รูป (พื้นไม้/ลายไม้ถี่/กระดาษ/ผ้า/ของรก/มืด, เอียง ±20°, ตั้ง/นอน, นิ้วบังขอบ, เบลอ, noise, JPEG,
 *   รูปไม่มีบัตร 10%): บัตรถูก ~92–94% (กึ่งกลางคลาด <3% มุม <2° ขนาด <5%), รูปไม่มีบัตรแต่ตอบว่าเจอ ~8%
 *   ใช้เวลา ~0.1–0.3 วินาทีบนเดสก์ท็อป (ยังไม่ได้วัดกับรูปถ่ายบัตรจริง)
 * ponytail: heuristic — พื้นหลังสีเดียวกับบัตร, ของสี่เหลี่ยมสัดส่วนเดียวกับบัตรวางข้าง ๆ, นิ้วบังขอบเกินครึ่งด้าน
 *   จะพลาดได้ (คนแก้ในหน้าต่างครอป) ถ้าพลาดบ่อยกับรูปจริงค่อยเปลี่ยนเป็นโมเดลตรวจเอกสาร (OpenCV.js / ML) — หนักกว่ามาก
 */

/** ตำแหน่งบัตรในพิกัดรูปต้นฉบับ: จุดกึ่งกลาง · ด้านยาว/สั้น (px) · องศาที่ต้องหมุน (ตามเข็ม) ให้ด้านยาวเป็นแนวนอน */
export interface CardBox {
  cx: number
  cy: number
  long: number
  short: number
  rotate: number
  /** บัตรตั้ง (ต้องหมุน 90°) — ทิศขึ้น/ลงเดาไม่ได้ ผู้ใช้อาจต้องหมุนกลับหัวเอง */
  portrait: boolean
  score: number
}

type Src = CanvasImageSource & { width: number; height: number }

const SIZE = 480 // ประมวลผลที่ด้านยาวไม่เกินนี้ — พอสำหรับหาขอบ และเร็วบนมือถือ
const TOL = 0.1 // สัดส่วนกรอบคลาดจากบัตรจริงได้เท่านี้ (เลนส์/มุมกล้องทำให้ไม่เป๊ะ) — A4 (1.414) หลุดเกณฑ์พอดี
const CANDS = 32 // เส้นแนวตั้ง/แนวนอนที่นำมาลองจับคู่
const MIN_SCORE = 0.3

export function detectCard(src: Src, aspect: number): CardBox | null {
  const iw = src.width
  const ih = src.height
  // รูปที่ครอปเป็นสัดส่วนบัตรมาแล้ว (เช่นจากการนำเข้าทีละมาก) — ทั้งรูปคือบัตร ไม่ต้องหาในรูป
  const ia = iw / ih
  if (Math.abs(ia / aspect - 1) < 0.03 || Math.abs(1 / ia / aspect - 1) < 0.03) {
    const portrait = ia < 1
    return { cx: iw / 2, cy: ih / 2, long: Math.max(iw, ih), short: Math.min(iw, ih), rotate: portrait ? 90 : 0, portrait, score: 1 }
  }

  const k = Math.min(1, SIZE / Math.max(iw, ih))
  const sw = Math.max(1, Math.round(iw * k))
  const sh = Math.max(1, Math.round(ih * k))

  // ย่อรูปครั้งเดียว — รูปกล้องมือถือ 12MP ถ้าย่อใหม่ทุกมุมที่ลองจะช้ามากบนมือถือ
  const small = document.createElement('canvas')
  small.width = sw
  small.height = sh
  small.getContext('2d')!.drawImage(src, 0, 0, sw, sh)
  src = small
  const base = edges(render(src, sw, sh, 0))
  // กรอบในรูปที่หมุนตรงแล้ว → พิกัดรูปย่อที่ไม่หมุน (หมุนจุดกึ่งกลางกลับ +tilt รอบกึ่งกลางรูป)
  const unrotate = (f: Found, tilt: number, img: Img): Box => {
    const a = (tilt * Math.PI) / 180
    const ux = f.cx - img.W / 2
    const uy = f.cy - img.H / 2
    return { cx: sw / 2 + ux * Math.cos(a) - uy * Math.sin(a), cy: sh / 2 + ux * Math.sin(a) + uy * Math.cos(a), w: f.w, h: f.h, tilt, score: 0 }
  }

  // รอบแรก: ทุกมุมจากฮิสโตแกรม → กรอบที่ดีที่สุด → ขัดมุม ±8° — เลือกด้วยคะแนนหลังขัด (ยอดฮิสโตแกรมคลาดได้ถึง ~7°
  // จาก Sobel และลวดลาย; คะแนนหยาบใช้ขอบที่ขยาย ±2px แยกขอบบัตรกับลายไม้ข้าง ๆ ไม่ค่อยออก)
  let best: Box | null = null
  let raw = 0
  for (const tilt of dominantTilts(base)) {
    const img = tilt === 0 ? base : edges(render(src, sw, sh, -tilt))
    const f = findBox(img, aspect)[0]
    if (!f) continue
    const r = refine(base, unrotate(f, tilt, img), aspect, 8)
    if (!best || r.score > best.score) [best, raw] = [r, f.score]
  }
  if (!best || raw < MIN_SCORE) return null

  // รอบสอง: บนบัตรมีกรอบด้านใน (ช่องรูปถ่าย/แถบหัวบัตร) ขอบคมกว่าขอบบัตรจริงที่โดนนิ้วบัง — ที่มุมที่ขัดแล้ว
  // ลองกรอบที่ใหญ่กว่าและครอบกรอบนี้ไว้ (หลังขัดแล้วยังใหญ่กว่าจริง) เลือกอันที่ขอบดีสุด ถ้าคะแนนไม่ต่ำกว่ากรอบในมาก
  // เกณฑ์ 88% กันกรอบที่ขยายไปเกาะลายไม้; ใหญ่กว่า 2 เท่าขึ้นไป (ช่องรูปถ่าย → ทั้งบัตร) ผ่อนเหลือ 70%
  const inner = best
  const innerArea = inner.w * inner.h
  const img = edges(render(src, sw, sh, -inner.tilt))
  let outer: Box | null = null
  let tries = 0
  for (const f of findBox(img, aspect)) {
    const o = unrotate(f, inner.tilt, img)
    if (o.w * o.h < 1.06 * innerArea || inside(inner, o) < 0.85) continue
    const r = refine(base, o, aspect, 0)
    const need = r.w * r.h >= 2 * innerArea ? 0.7 : 0.88
    if (r.w * r.h >= 1.06 * innerArea && r.score >= need * inner.score && (!outer || r.score > outer.score)) outer = r
    if (++tries >= 20) break
  }
  if (outer) best = outer

  const portrait = best.h > best.w
  return {
    cx: best.cx / k,
    cy: best.cy / k,
    long: Math.max(best.w, best.h) / k,
    short: Math.min(best.w, best.h) / k,
    rotate: -best.tilt + (portrait ? 90 : 0),
    portrait,
    score: best.score,
  }
}

/** กรอบในพิกัดรูปย่อที่ไม่หมุน: กึ่งกลาง · กว้าง/สูงตามแกนของกรอบ · มุมเอียงของแกนกว้าง (องศา ตามเข็ม) */
interface Box {
  cx: number
  cy: number
  w: number
  h: number
  tilt: number
  score: number
}

/**
 * ขัดมุม/แนวขอบบนรูปที่ไม่หมุน: ไล่มุม ±span° (หยาบทีละ 1° แล้วละเอียดทีละ 0.25°) แต่ละมุมเลื่อนแต่ละด้านหาแนว
 * ที่มีขอบทิศตรงกันมากสุด — มุมจากฮิสโตแกรมคลาดได้ 2–5° เมื่อบนบัตร/พื้นหลังมีลวดลาย แต่ตำแหน่งกรอบคร่าว ๆ ยังถูก
 */
function refine({ W, H, gx, gy, mag, T }: Img, b: Box, aspect: number, span: number): Box {
  const R = Math.max(3, Math.round(0.05 * Math.min(b.w, b.h)))
  // พิกเซลบนเส้นพอดีได้ 1 ข้าง ๆ ได้ 0.6 — ให้ยอดคมขึ้น ไม่เป็นที่ราบกว้าง 3px ที่ทำให้กรอบเลื่อนไปข้างหนึ่ง
  const hit = (x: number, y: number, nx: number, ny: number) => {
    for (const e of [0, -1, 1]) {
      const xi = Math.round(x + e * nx)
      const yi = Math.round(y + e * ny)
      if (xi < 0 || yi < 0 || xi >= W || yi >= H) continue
      const i = yi * W + xi
      const m = mag[i]!
      if (m > T && Math.abs(gx[i]! * nx + gy[i]! * ny) > 0.94 * m) return e ? 0.6 : 1 // ทิศขอบคลาดไม่เกิน 20°
    }
    return 0
  }
  // แนวที่ดีที่สุดของด้านหนึ่ง: เส้นตั้งฉากกับ n ห่างจากกึ่งกลาง s0±R ยาว ±half (ไม่นับมุมมน 15%)
  // หักคะแนนถ้าเส้นลากเลยมุมออกไป — ขอบบัตรจบที่มุม แต่ลายไม้/ขอบโต๊ะลากยาวทั้งรูป
  const side = (nx: number, ny: number, s0: number, half: number) => {
    let bs = s0
    let bc = -1
    for (let s = s0 - R; s <= s0 + R; s++) {
      const at = (t: number) => hit(b.cx + s * nx - t * ny, b.cy + s * ny + t * nx, nx, ny)
      let c = 0
      let n = 0
      for (let t = -half * 0.85; t <= half * 0.85; t += 2, n++) c += at(t)
      let x = 0
      let m = 0
      for (let t = half * 1.08; t <= half * 1.3; t += 2, m += 2) x += at(t) + at(-t)
      const v = (c / n) * (1 - (0.8 * x) / (m || 1))
      if (v > bc) [bc, bs] = [v, s]
    }
    return [bs, bc] as const
  }
  const at = (tilt: number): Box => {
    const a = (tilt * Math.PI) / 180
    const ux = Math.cos(a)
    const uy = Math.sin(a)
    const [l, cl] = side(ux, uy, -b.w / 2, b.h / 2)
    const [r, cr] = side(ux, uy, b.w / 2, b.h / 2)
    const [t, ct] = side(-uy, ux, -b.h / 2, b.w / 2)
    const [d, cd] = side(-uy, ux, b.h / 2, b.w / 2)
    const mu = (l + r) / 2
    const mv = (t + d) / 2
    return { cx: b.cx + mu * ux - mv * uy, cy: b.cy + mu * uy + mv * ux, w: r - l, h: d - t, tilt, score: Math.sqrt(Math.sqrt(cl * cr * ct * cd)) }
  }
  let best = at(b.tilt)
  const consider = (tilt: number) => {
    const c = at(tilt)
    const dev = Math.abs((c.w > c.h ? c.w / c.h : c.h / c.w) / aspect - 1)
    if (dev <= TOL && c.score > best.score) best = c
  }
  for (let d = -span; d <= span; d++) if (d) consider(b.tilt + d)
  const mid = best.tilt
  for (const d of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) consider(mid + d)
  return best
}

interface Img {
  W: number
  H: number
  gx: Float32Array
  gy: Float32Array
  mag: Float32Array
  T: number
}

/** วาดรูปย่อหมุน deg องศารอบกึ่งกลาง ลงผ้าใบที่พอดีกรอบหลังหมุน (มุมที่ว่างโปร่งใส — edges() ข้ามขอบตรงนั้น) */
function render(src: Src, sw: number, sh: number, deg: number) {
  const a = (deg * Math.PI) / 180
  const W = Math.ceil(Math.abs(sw * Math.cos(a)) + Math.abs(sh * Math.sin(a)))
  const H = Math.ceil(Math.abs(sw * Math.sin(a)) + Math.abs(sh * Math.cos(a)))
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.translate(W / 2, H / 2)
  ctx.rotate(a)
  ctx.drawImage(src, -sw / 2, -sh / 2, sw, sh)
  return { d: ctx.getImageData(0, 0, W, H).data, W, H }
}

/** Sobel แยกช่อง R/G/B เอาช่องที่ขอบแรงสุด — บัตรฟ้าบนโต๊ะไม้สว่างใกล้กันก็ยังเห็นขอบจากสี */
function edges({ d, W, H }: { d: Uint8ClampedArray; W: number; H: number }): Img {
  const n = W * H
  const gx = new Float32Array(n)
  const gy = new Float32Array(n)
  const mag = new Float32Array(n)
  let max = 0
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      const q = i << 2
      const w4 = W << 2
      // ติดมุมโปร่งใสจากการหมุน — ไม่ใช่ขอบจริงในรูป
      if ((d[q - w4 - 1]! & d[q - w4 + 3]! & d[q - w4 + 7]! & d[q - 1]! & d[q + 7]! & d[q + w4 - 1]! & d[q + w4 + 3]! & d[q + w4 + 7]! & d[q + 3]!) !== 255) continue
      let bx = 0
      let by = 0
      let bm = -1
      for (let ch = 0; ch < 3; ch++) {
        const tl = d[((i - W - 1) << 2) + ch]!
        const t = d[((i - W) << 2) + ch]!
        const tr = d[((i - W + 1) << 2) + ch]!
        const l = d[((i - 1) << 2) + ch]!
        const r = d[((i + 1) << 2) + ch]!
        const bl = d[((i + W - 1) << 2) + ch]!
        const b = d[((i + W) << 2) + ch]!
        const br = d[((i + W + 1) << 2) + ch]!
        const sx = tr + 2 * r + br - tl - 2 * l - bl
        const sy = bl + 2 * b + br - tl - 2 * t - tr
        const m = sx * sx + sy * sy
        if (m > bm) {
          bm = m
          bx = sx
          by = sy
        }
      }
      gx[i] = bx
      gy[i] = by
      const m = Math.sqrt(bm)
      mag[i] = m
      if (m > max) max = m
    }
  }
  // เกณฑ์ขอบ = เปอร์เซ็นไทล์ที่ 85 ของความแรงขอบ (ปรับตามรูป ไม่ใช่ค่าตายตัว) แต่ไม่ต่ำกว่าสัญญาณรบกวน
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) hist[Math.min(255, Math.floor((mag[i]! / (max || 1)) * 255))]!++
  let acc = 0
  let bin = 255
  for (let b = 0; b < 256; b++) {
    acc += hist[b]!
    if (acc >= n * 0.85) {
      bin = b
      break
    }
  }
  return { W, H, gx, gy, mag, T: Math.max(40, (bin / 255) * max) }
}

/**
 * มุมเอียงที่น่าจะเป็น (องศา ตามเข็ม −45..45] จากฮิสโตแกรมทิศขอบ mod 90 — 0 เสมอ + ยอดอื่น 4 อันดับ
 * ยอดคลาดจากมุมจริงได้หลายองศา (Sobel/ลวดลาย) — refine() ขัดต่อ ±8°
 */
function dominantTilts({ gx, gy, mag, T }: Img): number[] {
  const B = 180 // ช่องละ 0.5°
  const hist = new Float32Array(B)
  for (let i = 0; i < mag.length; i++) {
    if (mag[i]! <= T) continue
    const deg = ((((Math.atan2(gy[i]!, gx[i]!) * 180) / Math.PI) % 90) + 90) % 90
    hist[Math.floor(deg * 2) % B]! += mag[i]!
  }
  // ตัดย่าน ±2° รอบ 0° ทิ้ง (ลองมุม 0 เสมออยู่แล้ว) — ลายไม้/บล็อก JPEG ที่ 0° สูงและกว้างจนยอดของบัตรที่เอียง
  // ไม่กี่องศากลายเป็นแค่ไหล่ ไม่ใช่ยอด
  for (let b = -4; b < 4; b++) hist[(b + B) % B] = 0
  const sm = new Float32Array(B)
  for (let b = 0; b < B; b++) for (let o = -2; o <= 2; o++) sm[b]! += hist[(b + o + B) % B]! * (3 - Math.abs(o))
  // เอาเฉพาะยอดจริง (สูงสุดในช่วง ±2°) — ไล่หาค่าสูงสุดเฉย ๆ จะได้ไหล่ของยอดใหญ่ซ้ำ ๆ
  const tops: { deg: number; v: number }[] = []
  for (let b = 0; b < B; b++) {
    const v = sm[b]!
    let top = v > 0
    for (let o = 1; o <= 4 && top; o++) top = v > sm[(b + o) % B]! && v >= sm[(b - o + B) % B]!
    if (!top) continue
    // ประมาณยอดระหว่างช่องด้วยพาราโบลา — ละเอียดกว่า 0.5°
    const l = sm[(b + B - 1) % B]!
    const r = sm[(b + 1) % B]!
    const den = l - 2 * v + r
    const off = den < 0 ? (0.5 * (l - r)) / den : 0
    let deg = (b + off) / 2 + 0.25
    if (deg > 45) deg -= 90
    if (Math.abs(deg) > 0.6) tops.push({ deg, v })
  }
  tops.sort((a, b) => b.v - a.v)
  return [0, ...tops.slice(0, 4).map((t) => t.deg)]
}

interface Found {
  cx: number
  cy: number
  w: number
  h: number
  score: number
}

/** กรอบสัดส่วนบัตรทุกกรอบที่มีขอบพอสมควร เรียงคะแนนมากไปน้อย (พิกัดรูปที่หมุนตรงแล้ว) */
function findBox({ W, H, gx, gy, mag, T }: Img, aspect: number): Found[] {
  const n = W * H
  // ขอบแนวตั้ง (เกรเดียนต์ไปทางแกน x) / แนวนอน — แล้วเผื่อ ±2px ขวางเส้น (รูปหมุนไม่ตรงเป๊ะ/ขอบมน)
  const V = new Uint8Array(n)
  const Hz = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (mag[i]! <= T) continue
    const ax = Math.abs(gx[i]!)
    const ay = Math.abs(gy[i]!)
    if (ax > 2.5 * ay) V[i] = 1
    else if (ay > 2.5 * ax) Hz[i] = 1
  }
  const PV = new Int32Array(W * (H + 1)) // สะสมตามคอลัมน์: PV[x*(H+1)+y]
  const PH = new Int32Array(H * (W + 1)) // สะสมตามแถว:   PH[y*(W+1)+x]
  for (let x = 0; x < W; x++) {
    const x0 = Math.max(0, x - 2)
    const x1 = Math.min(W - 1, x + 2)
    for (let y = 0; y < H; y++) {
      let v = 0
      for (let xx = x0; xx <= x1 && !v; xx++) v = V[y * W + xx]!
      PV[x * (H + 1) + y + 1] = PV[x * (H + 1) + y]! + v
    }
  }
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - 2)
    const y1 = Math.min(H - 1, y + 2)
    for (let x = 0; x < W; x++) {
      let h = 0
      for (let yy = y0; yy <= y1 && !h; yy++) h = Hz[yy * W + x]!
      PH[y * (W + 1) + x + 1] = PH[y * (W + 1) + x]! + h
    }
  }
  const covV = (x: number, y1: number, y2: number) => (PV[x * (H + 1) + y2]! - PV[x * (H + 1) + y1]!) / (y2 - y1)
  const covH = (y: number, x1: number, x2: number) => (PH[y * (W + 1) + x2]! - PH[y * (W + 1) + x1]!) / (x2 - x1)

  const cand: Found[] = []
  const minArea = 0.05 * W * H
  // คู่เส้นจากทั้งรูปตามแกนหนึ่ง (a1,a2) แล้วหาขอบอีกแกนเฉพาะช่วงระหว่างคู่นั้น — ลายไม้/ขอบโต๊ะที่ยาวเต็มรูป
  // จะไม่เบียดขอบบัตร (ยาวแค่ช่วงบัตร) ตกอันดับ; ทำสองรอบสลับแกน
  const search = (
    A: number[],
    covA: (a: number, b1: number, b2: number) => number,
    covB: (b: number, a1: number, a2: number) => number,
    lenB: number,
    vertical: boolean,
  ) => {
    const prof = new Float32Array(lenB)
    for (const a1 of A) {
      for (const a2 of A) {
        const span = a2 - a1
        if (span <= 0) continue
        for (let b = 0; b < lenB; b++) prof[b] = covB(b, a1, a2)
        // ยอดของโปรไฟล์ (ขอบที่ขยาย ±2px เป็นที่ราบ — เอากึ่งกลางที่ราบ) เรียงแรงสุด ห่างกัน ≥3px ไม่เกิน 16 แนว
        const tops: number[] = []
        for (let b = 1; b < lenB - 1; b++) {
          const v = prof[b]!
          if (v < 0.25 || v <= prof[b - 1]!) continue
          let e = b
          while (e + 1 < lenB && prof[e + 1] === v) e++
          if (e + 1 >= lenB || prof[e + 1]! < v) tops.push((b + e) >> 1)
          b = e
        }
        tops.sort((x, y) => prof[y]! - prof[x]!)
        const B: number[] = []
        for (const t of tops) if (B.length < 16 && B.every((o) => Math.abs(o - t) >= 3)) B.push(t)
        for (const b1 of B) {
          for (const b2 of B) {
            const d = b2 - b1
            if (d <= 0 || span * d < minArea) continue
            const dev = Math.abs((span > d ? span / d : d / span) / aspect - 1)
            if (dev > TOL) continue
            // ค่าเฉลี่ยเรขาคณิต — ต้องมีขอบครบทุกด้าน ด้านเดียวว่างคะแนนตกทั้งกรอบ; กรอบใหญ่/สัดส่วนตรงได้เปรียบนิดหน่อย
            const score =
              Math.sqrt(Math.sqrt(covA(a1, b1, b2) * covA(a2, b1, b2) * prof[b1]! * prof[b2]!)) *
              (0.85 + 0.15 * Math.sqrt((span * d) / (W * H))) *
              (1 - dev)
            if (score <= 0.2) continue
            const [cA, cB] = [(a1 + a2) / 2, (b1 + b2) / 2]
            cand.push(vertical ? { cx: cA, cy: cB, w: span, h: d, score } : { cx: cB, cy: cA, w: d, h: span, score })
          }
        }
      }
    }
  }
  search(peaks(W, (x) => PV[x * (H + 1) + H]!, Math.max(4, W * 0.02)), covV, covH, H, true)
  search(peaks(H, (y) => PH[y * (W + 1) + W]!, Math.max(4, H * 0.02)), covH, covV, W, false)
  return cand.sort((a, b) => b.score - a.score)
}

/** สัดส่วนพื้นที่ของ a ที่อยู่ใน c (สองกรอบเอียงมุมเดียวกัน — วัดตามแกนของ a) */
function inside(a: Box, c: Box) {
  const t = (a.tilt * Math.PI) / 180
  const dx = c.cx - a.cx
  const dy = c.cy - a.cy
  const du = dx * Math.cos(t) + dy * Math.sin(t)
  const dv = dy * Math.cos(t) - dx * Math.sin(t)
  const ix = Math.min(a.w / 2, du + c.w / 2) - Math.max(-a.w / 2, du - c.w / 2)
  const iy = Math.min(a.h / 2, dv + c.h / 2) - Math.max(-a.h / 2, dv - c.h / 2)
  return ix > 0 && iy > 0 ? (ix * iy) / (a.w * a.h) : 0
}

/** ตำแหน่งยอดของโปรไฟล์ (ห่างกันอย่างน้อย radius) เรียงจากแรงสุด ไม่เกิน CANDS ตำแหน่ง */
function peaks(len: number, val: (i: number) => number, radius: number): number[] {
  const idx = Array.from({ length: len }, (_, i) => i).filter((i) => val(i) > 0)
  idx.sort((a, b) => val(b) - val(a))
  const out: number[] = []
  for (const i of idx) {
    if (out.every((o) => Math.abs(o - i) >= radius)) out.push(i)
    if (out.length >= CANDS) break
  }
  return out
}
