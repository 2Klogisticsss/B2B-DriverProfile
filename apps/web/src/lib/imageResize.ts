const MAX_SOURCE_BYTES = 20 * 1024 * 1024

/** สัดส่วนบัตร ปชช./ใบขับขี่จริงตามมาตรฐาน ISO/IEC 7810 ID-1 (85.6 × 54 มม.) */
export const ID_CARD_ASPECT = 1.586

export class ImageResizeError extends Error {}

export function validateImageFile(file: File) {
  if (!file.type.startsWith('image/')) {
    throw new ImageResizeError('ไฟล์ต้องเป็นรูปภาพเท่านั้น')
  }
  if (file.size > MAX_SOURCE_BYTES) {
    throw new ImageResizeError('ไฟล์ใหญ่เกินไป (จำกัด 20MB)')
  }
}

/**
 * อ่านไฟล์เป็น bitmap พร้อมแก้ทิศทางรูปที่หมุนมาจากกล้องมือถือให้อัตโนมัติ (EXIF
 * orientation) — ใช้ bitmap เดียวกันนี้ทั้งตอนพรีวิวให้ผู้ใช้ลากครอปและตอนวาด
 * ผลลัพธ์จริง กันพิกัดเพี้ยนถ้ารูปที่เห็นกับรูปที่ครอปไม่ตรงกัน
 */
export async function loadOrientedBitmap(file: File): Promise<ImageBitmap> {
  validateImageFile(file)
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new ImageResizeError('เปิดไฟล์รูปนี้ไม่ได้')
  }
}
