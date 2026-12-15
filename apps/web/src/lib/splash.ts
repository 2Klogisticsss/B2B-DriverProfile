/**
 * หน้าโหลดตอนเปิดระบบ (#splash ใน index.html) — ขึ้นตั้งแต่เฟรมแรกก่อน JS ของแอปโหลดเสร็จ
 * React ไม่ได้วาดหน้านี้เอง แค่สั่งแสดง/ซ่อน จึงไม่มีจังหวะกระตุกตอนส่งต่อ และซ่อนแบบ
 * เติมแถบให้เต็มก่อน แล้วค่อย ๆ จางทับหน้าจริงที่วาดเสร็จแล้วข้างใต้
 */
import { useEffect } from 'react'

let holders = 0

function sync() {
  const el = document.getElementById('splash')
  if (!el) return
  const hide = holders === 0
  if (hide === el.classList.contains('boot-out')) return
  const fill = el.querySelector<HTMLElement>('.boot-fill')
  if (hide) {
    // หยุดการเติมเองที่ตำแหน่งปัจจุบัน แล้วเติมต่อจนเต็ม — ถอด animation เฉย ๆ แถบจะเด้งกลับไป 0
    if (fill) {
      fill.style.width = getComputedStyle(fill).width
      fill.style.animation = 'none'
      void fill.offsetWidth
      fill.style.transition = 'width 0.3s ease-out'
      fill.style.width = '100%'
    }
    // ข้อความ "ช้ากว่าปกติ" ใช้กับการเปิดครั้งแรกเท่านั้น — แสดงซ้ำหลังล็อกอินต้องไม่โผล่ทันที
    el.querySelector('.boot-slow')?.remove()
  } else {
    fill?.removeAttribute('style') // แสดงซ้ำ: แถบเริ่มเติมใหม่จาก 0
  }
  el.classList.toggle('boot-out', hide)
}

/** ค้างหน้าโหลดไว้ตราบที่คอมโพเนนต์ที่เรียกยังอยู่บนจอ พร้อมข้อความบอกว่ากำลังทำอะไร */
export function useSplash(status: string) {
  useEffect(() => {
    holders++
    const text = document.querySelector('#splash .boot-status')
    if (text) text.textContent = status
    sync()
    return () => {
      holders--
      // รอหนึ่งจังหวะ — BootScreen ตัวหนึ่งถอดแล้วอีกตัวติดตั้งในรอบเดียวกันได้ (และ StrictMode
      // ถอด/ติดตั้งซ้ำตอน dev) ถ้าซ่อนทันทีแถบจะเติมเต็มแล้วเริ่มใหม่ให้เห็น
      setTimeout(sync)
    }
  }, [status])
}

/**
 * เรียกจากราก หลัง render แรก — effect ของลูกรันก่อนพ่อ ถ้าไม่มีใครถือหน้าโหลดไว้
 * (เช่น แอปพังตั้งแต่แรกแล้ว ErrorBoundary วาดหน้า error) ต้องซ่อน ไม่งั้นบังหน้า error ถาวร
 */
export function releaseSplash() {
  sync()
}
