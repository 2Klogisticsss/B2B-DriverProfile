/**
 * หน้าโหลดตอนเปิดระบบ (#splash ใน index.html) — ขึ้นตั้งแต่เฟรมแรกก่อน JS ของแอปโหลดเสร็จ
 * React ไม่ได้วาดหน้านี้เอง แค่สั่งแสดง/ซ่อน จึงไม่มีจังหวะกระตุกตอนส่งต่อ และซ่อนแบบ
 * ค่อย ๆ จางทับหน้าจริงที่วาดเสร็จแล้วข้างใต้
 */
import { useEffect } from 'react'

let holders = 0

function sync() {
  const el = document.getElementById('splash')
  if (!el) return
  const hide = holders === 0
  el.classList.toggle('boot-out', hide)
  // ข้อความ "ช้ากว่าปกติ" ใช้กับการเปิดครั้งแรกเท่านั้น — แสดงซ้ำหลังล็อกอินต้องไม่โผล่ทันที
  if (hide) el.querySelector('.boot-slow')?.remove()
}

/** ค้างหน้าโหลดไว้ตราบที่คอมโพเนนต์ที่เรียกยังอยู่บนจอ */
export function useSplash() {
  useEffect(() => {
    holders++
    sync()
    return () => {
      holders--
      sync()
    }
  }, [])
}

/**
 * เรียกจากราก หลัง render แรก — effect ของลูกรันก่อนพ่อ ถ้าไม่มีใครถือหน้าโหลดไว้
 * (เช่น แอปพังตั้งแต่แรกแล้ว ErrorBoundary วาดหน้า error) ต้องซ่อน ไม่งั้นบังหน้า error ถาวร
 */
export function releaseSplash() {
  sync()
}
