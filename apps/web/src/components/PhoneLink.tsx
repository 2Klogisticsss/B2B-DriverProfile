import { fmtPhone } from '../lib/format'
import { IconPhone } from './icons'

/** เบอร์โทรที่แตะแล้วโทรออก — มือถือแสดงเป็นปุ่มมีไอคอน (ดู .phone-link ใน index.css) */
export default function PhoneLink({ phone }: { phone: string | null | undefined }) {
  if (!phone) return <>{fmtPhone(phone)}</>
  return (
    <a href={`tel:${phone}`} className="phone-link" title="กดเพื่อโทรออก">
      <IconPhone size={14} />
      {fmtPhone(phone)}
    </a>
  )
}
