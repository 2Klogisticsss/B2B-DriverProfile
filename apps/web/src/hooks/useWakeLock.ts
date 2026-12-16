import { useEffect } from 'react'

/** กันจอดับระหว่างงานยาว (นำเข้าไฟล์) — มือถือจอดับแล้วหน้าเว็บถูกพัก งานค้างกลางทาง
 *  เบราว์เซอร์ที่ไม่รองรับ/ปฏิเสธก็แค่ไม่ได้กันจอ งานยังทำต่อตามปกติ
 *  ponytail: สลับไปแอปอื่นแล้วเบราว์เซอร์ปล่อยเอง ไม่ขอคืนตอนกลับมา (ข้อความบนจอบอกให้อยู่หน้านี้อยู่แล้ว) */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined
    let released = false
    navigator.wakeLock
      .request('screen')
      .then((l) => (released ? void l.release() : (lock = l)))
      .catch(() => {})
    return () => {
      released = true
      void lock?.release()
    }
  }, [active])
}
