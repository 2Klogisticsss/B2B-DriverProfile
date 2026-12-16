import { useEffect, useId, useRef, useState } from 'react'
import { loadOrientedBitmap, ImageResizeError } from '../lib/imageResize'
import { detectCard, type CardBox } from '../lib/cardDetect'

const FRAME_W = 420
const OUT_W = 1000
const MAX_ZOOM = 8 // บัตรเล็กในรูปใหญ่ (ถ่ายไกล) ต้องซูมมากกว่า 4 เท่าถึงจะเต็มกรอบ
const MAX_TILT = 45 // ±45° + หมุนทีละ 90° = ได้ทุกมุม (จัดกรอบอัตโนมัติใช้ทั้งช่วง)

interface Props {
  file: File
  /** กว้าง/สูง ของกรอบครอป — ตามสัดส่วนบัตรจริง ISO/IEC 7810 ID-1 */
  aspect: number
  title: string
  onCancel: () => void
  onConfirm: (blob: Blob) => void
}

/** ตำแหน่งรูปในกรอบ: จุดกึ่งกลางรูป (พิกัดกรอบ) · ซูม (1 = พอดีเต็มกรอบ) · หมุนทีละ 90° · เอียงละเอียด (องศา) */
interface View {
  cx: number
  cy: number
  zoom: number
  quarter: number
  tilt: number
}

type Pt = { x: number; y: number }

/**
 * ครอป/หมุน/ปรับเอียงรูปบัตร — กรอบนิ่งเป็นสัดส่วนบัตร ผู้ใช้ลาก/ซูม (สองนิ้วบนมือถือ)/หมุนรูปข้างใต้
 * ภาพในกรอบกับไฟล์ที่บันทึกวาดด้วยฟังก์ชันเดียวกัน (draw) ต่างกันแค่ความละเอียด — เห็นอะไรได้อย่างนั้น
 * ไม่ต้องคำนวณพิกัดย้อนกลับจากการหมุน
 */
export default function CropDialog({ file, aspect, title, onCancel, onConfirm }: Props) {
  const frameH = Math.round(FRAME_W / aspect)
  const outH = Math.round(OUT_W / aspect)
  const zoomId = useId()
  const tiltId = useId()
  const dpr = Math.min(2, window.devicePixelRatio || 1)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const bitmapRef = useRef<ImageBitmap | null>(null)
  const pointers = useRef(new Map<number, Pt>())
  const gesture = useRef<{ view: View; mid: Pt; dist: number } | null>(null)

  const [ready, setReady] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<View>({ cx: FRAME_W / 2, cy: frameH / 2, zoom: 1, quarter: 0, tilt: 0 })
  /** ผลหาบัตรอัตโนมัติ — undefined = ยังไม่ได้หา, null = หาไม่เจอ */
  const [auto, setAuto] = useState<CardBox | null | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    loadOrientedBitmap(file)
      .then((bmp) => {
        if (cancelled) return bmp.close()
        bitmapRef.current = bmp
        // หาบัตรแล้วจัดกรอบให้ทันที — เป็นแค่ข้อเสนอ คนตรวจ/แก้แล้วกดบันทึกเอง (หาพลาดก็ไม่ทำให้เปิดรูปไม่ได้)
        let found: CardBox | null = null
        try {
          found = detectCard(bmp, aspect)
        } catch {
          found = null
        }
        setAuto(found)
        if (found) setView(autoView(found))
        setReady(true)
      })
      .catch((e: Error) => setErr(e instanceof ImageResizeError ? e.message : 'เปิดไฟล์รูปนี้ไม่ได้'))
    return () => {
      cancelled = true
      bitmapRef.current?.close()
    }
  }, [file, aspect])

  /** ขนาดรูปหลังหมุน 90° + สเกลที่ทำให้รูปคลุมกรอบพอดี (รวมมุมที่เอียง) */
  function fit(v: View) {
    const bmp = bitmapRef.current!
    const [w, h] = v.quarter % 2 ? [bmp.height, bmp.width] : [bmp.width, bmp.height]
    const t = (Math.abs(v.tilt) * Math.PI) / 180
    const needW = FRAME_W * Math.cos(t) + frameH * Math.sin(t)
    const needH = FRAME_W * Math.sin(t) + frameH * Math.cos(t)
    const s = Math.max(needW / w, needH / h) * v.zoom
    return { s, w, h, needW, needH }
  }

  /** ตำแหน่งที่ทำให้บัตรที่หาเจอเต็มกรอบพอดี: หมุนตาม b.rotate (แยกเป็น 90° + เอียง) แล้วเลื่อนให้กึ่งกลางบัตรอยู่กลางกรอบ */
  function autoView(b: CardBox): View {
    const bmp = bitmapRef.current!
    const q = Math.round(b.rotate / 90)
    const base: View = { cx: FRAME_W / 2, cy: frameH / 2, zoom: 1, quarter: ((q % 4) + 4) % 4, tilt: b.rotate - q * 90 }
    const cover = fit(base).s
    // ขยายเกินขอบบัตร 1.5% กันพื้นหลังโผล่เป็นเส้นที่ขอบ — ยกเว้นรูปที่ครอปเป็นบัตรมาแล้ว (ไม่ให้แคบลงทุกครั้งที่ปรับซ้ำ)
    const over = b.long >= Math.max(bmp.width, bmp.height) - 1 ? 1 : 1.015
    const zoom = Math.min(MAX_ZOOM, Math.max(1, (Math.max(FRAME_W / b.long, frameH / b.short) * over) / cover))
    const s = cover * zoom
    const a = (b.rotate * Math.PI) / 180
    const dx = b.cx - bmp.width / 2
    const dy = b.cy - bmp.height / 2
    return clamp({
      ...base,
      zoom,
      cx: FRAME_W / 2 - s * (dx * Math.cos(a) - dy * Math.sin(a)),
      cy: frameH / 2 - s * (dx * Math.sin(a) + dy * Math.cos(a)),
    })
  }

  /** ไม่ให้ลากจนกรอบมีที่ว่าง — ตรงเป๊ะเมื่อไม่เอียง เอียงแล้วคลาดได้นิดที่มุม (เห็นในกรอบก่อนบันทึกอยู่แล้ว) */
  function clamp(v: View): View {
    if (!bitmapRef.current) return v
    const { s, w, h, needW, needH } = fit(v)
    const mx = Math.max(0, (w * s - needW) / 2)
    const my = Math.max(0, (h * s - needH) / 2)
    return {
      ...v,
      cx: Math.min(FRAME_W / 2 + mx, Math.max(FRAME_W / 2 - mx, v.cx)),
      cy: Math.min(frameH / 2 + my, Math.max(frameH / 2 - my, v.cy)),
    }
  }

  function draw(ctx: CanvasRenderingContext2D, k: number, v: View) {
    const bmp = bitmapRef.current!
    ctx.setTransform(k, 0, 0, k, 0, 0)
    // JPEG ไม่มีความโปร่งใส — รองพื้นขาว (ส่วนโปร่งใสของ PNG / มุมที่เอียงจะเป็นสีขาว ไม่ใช่ดำ)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, FRAME_W, frameH)
    ctx.translate(v.cx, v.cy)
    ctx.rotate(((v.quarter * 90 + v.tilt) * Math.PI) / 180)
    const { s } = fit(v)
    ctx.scale(s, s)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
  }

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d')
    if (ctx && ready) draw(ctx, dpr, view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, ready])

  const update = (patch: Partial<View>) => setView((v) => clamp({ ...v, ...patch }))

  // ---- ลาก (นิ้วเดียว/เมาส์) และซูมสองนิ้ว — พิกัดแปลงเป็นหน่วยกรอบ (canvas ถูกย่อตามจอมือถือได้)
  function toFrame(e: React.PointerEvent<HTMLCanvasElement>): Pt {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - r.left) * FRAME_W) / r.width, y: ((e.clientY - r.top) * frameH) / r.height }
  }
  function startGesture(v: View) {
    const ps = [...pointers.current.values()]
    if (!ps.length) return (gesture.current = null)
    const mid = { x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length }
    const dist = ps.length > 1 ? Math.hypot(ps[0]!.x - ps[1]!.x, ps[0]!.y - ps[1]!.y) : 0
    gesture.current = { view: v, mid, dist }
  }
  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, toFrame(e))
    startGesture(view)
  }
  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const g = gesture.current
    if (!g || !pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, toFrame(e))
    const ps = [...pointers.current.values()]
    const mid = { x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length }
    const zoom =
      ps.length > 1 && g.dist > 0
        ? Math.min(MAX_ZOOM, Math.max(1, (g.view.zoom * Math.hypot(ps[0]!.x - ps[1]!.x, ps[0]!.y - ps[1]!.y)) / g.dist))
        : g.view.zoom
    setView(clamp({ ...g.view, zoom, cx: g.view.cx + mid.x - g.mid.x, cy: g.view.cy + mid.y - g.mid.y }))
  }
  function onPointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    pointers.current.delete(e.pointerId)
    startGesture(view) // ยกนิ้วหนึ่งจากสองนิ้ว — ลากต่อด้วยนิ้วที่เหลือได้โดยรูปไม่กระโดด
  }

  async function confirm() {
    if (!bitmapRef.current) return
    setBusy(true)
    setErr(null)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = OUT_W
      canvas.height = outH
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new ImageResizeError('เบราว์เซอร์ไม่รองรับการประมวลผลรูปภาพ')
      draw(ctx, OUT_W / FRAME_W, view)
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
      if (!blob) throw new ImageResizeError('บันทึกรูปไม่สำเร็จ')
      onConfirm(blob)
    } catch (e) {
      setErr(e instanceof ImageResizeError ? e.message : 'บันทึกรูปไม่สำเร็จ')
      setBusy(false)
    }
  }

  return (
    <div
      className="dialog-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel()
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-label={`ปรับรูป ${title}`} style={{ maxWidth: FRAME_W + 56 }}>
        <div className="card-head">
          <h2 style={{ fontSize: 16 }}>ปรับรูป{title}</h2>
          <button className="btn btn-sm btn-cancel" onClick={onCancel} disabled={busy}>
            ปิด
          </button>
        </div>

        <div className="card-pad crop-body">
          {!ready && !err && (
            <div className="crop-canvas" style={{ aspectRatio: `${FRAME_W} / ${frameH}`, display: 'grid', placeItems: 'center' }}>
              <span className="spinner" />
            </div>
          )}
          {err && (
            <div className="note-box err" style={{ width: '100%' }}>
              {err}
            </div>
          )}
          {ready && (
            <>
              <canvas
                ref={canvasRef}
                width={FRAME_W * dpr}
                height={frameH * dpr}
                className="crop-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
              <div className="muted" style={{ fontSize: 11.5, marginTop: -6, textAlign: 'center' }} aria-live="polite">
                {auto ? 'จัดกรอบให้อัตโนมัติแล้ว ตรวจดูก่อนบันทึก' : 'หาขอบบัตรอัตโนมัติไม่เจอ ลากให้บัตรเต็มกรอบเอง'}
                <br />
                {/* บัตรที่ถ่ายแนวตั้ง ทิศขึ้น/ลงเดาไม่ได้ — มีโอกาสกลับหัวครึ่งหนึ่ง */}
                {auto?.portrait ? 'ถ้าบัตรกลับหัว กดหมุน 2 ครั้ง' : 'ลากเพื่อเลื่อน · มือถือใช้สองนิ้วซูมได้'}
              </div>
              <div className="crop-rotate">
                <button type="button" className="btn btn-sm" onClick={() => update({ quarter: (view.quarter + 3) % 4 })}>
                  ↺ หมุนซ้าย
                </button>
                {auto && (
                  <button type="button" className="btn btn-sm" onClick={() => setView(autoView(auto))}>
                    จัดกรอบอัตโนมัติ
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => update({ quarter: (view.quarter + 1) % 4 })}>
                  หมุนขวา ↻
                </button>
              </div>
              <div className="crop-slider">
                <label htmlFor={zoomId}>ซูม</label>
                <input
                  id={zoomId}
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={view.zoom}
                  onChange={(e) => update({ zoom: Number(e.target.value) })}
                />
                <span />
              </div>
              <div className="crop-slider">
                <label htmlFor={tiltId}>เอียง</label>
                <input
                  id={tiltId}
                  type="range"
                  min={-MAX_TILT}
                  max={MAX_TILT}
                  step={0.5}
                  value={view.tilt}
                  onChange={(e) => update({ tilt: Number(e.target.value) })}
                  onDoubleClick={() => update({ tilt: 0 })}
                />
                <span className="num">{view.tilt.toFixed(1)}°</span>
              </div>
            </>
          )}

          <div className="row action-bar" style={{ justifyContent: 'flex-end', width: '100%', marginTop: 4 }}>
            <button className="btn btn-cancel" onClick={onCancel} disabled={busy}>
              ยกเลิก
            </button>
            <button aria-busy={busy} className="btn btn-primary" onClick={confirm} disabled={!ready || busy}>
              {busy ? 'กำลังบันทึก…' : 'บันทึกรูป'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
