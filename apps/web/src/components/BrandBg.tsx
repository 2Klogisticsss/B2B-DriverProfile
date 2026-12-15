import { useState, type CSSProperties } from 'react'

/**
 * ฉากหลังแบรนด์แบบเคลื่อนไหว — CSS อยู่ใน index.html (.brand-bg) ใช้ร่วมกับหน้าโหลด
 *
 * --bg-t ให้แอนิเมชันเดินต่อจากหน้าโหลด (ซึ่งเริ่มนับตั้งแต่เปิดหน้า) แทนที่จะเริ่มใหม่จากศูนย์
 * ตอนหน้าโหลดจางหายแสงกับคลื่นจึงอยู่ตำแหน่งเดียวกัน ไม่กระตุก
 */
export default function BrandBg() {
  const [t] = useState(() => `-${Math.round(performance.now())}ms`)
  return (
    <div className="brand-bg" aria-hidden="true" style={{ '--bg-t': t } as CSSProperties}>
      <i className="bg-glow-a" />
      <i className="bg-glow-b" />
      <i className="bg-glow-c" />
      <i className="bg-rings" />
      <i className="bg-pulse" />
      <i className="bg-pulse p2" />
      <i className="bg-pulse p3" />
      <i className="bg-vignette" />
    </div>
  )
}
