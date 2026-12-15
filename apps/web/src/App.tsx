import { useEffect, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './lib/auth'
import { IS_DEMO, supabase } from './lib/supabase'
import { roleLabel, fmtNum } from './lib/format'
import LineBadge from './components/LineBadge'
import LineConfirm, { isLineConfirmed, markLineConfirmed } from './components/LineConfirm'
import {
  IconBan,
  IconClock,
  IconLogout,
  IconMenu,
  IconPause,
  IconPin,
  IconStar,
  IconTarget,
  IconTruck,
  IconUpload,
  IconUsers,
} from './components/icons'
import ThemeToggle from './components/ThemeToggle'
import Login from './pages/Login'
import Drivers from './pages/Drivers'
import DriverProfile from './pages/DriverProfile'
import MyFavorites from './pages/MyFavorites'
import FindDriver from './pages/FindDriver'
import PendingRatings from './pages/PendingRatings'
import Suspended from './pages/Suspended'
import Blacklist from './pages/Blacklist'
import Upload from './pages/Upload'
import IdCardImport from './pages/IdCardImport'
import { ID_CARD_IMPORT_ENABLED } from './lib/idCardImport'
import NewJob from './pages/NewJob'
import ActivityLog from './pages/ActivityLog'
import { useSplash } from './lib/splash'

/**
 * อักษรย่อสำหรับ avatar กลม — เอาตัวแรกของคำแรกกับคำที่สอง ถ้ามีคำเดียวก็ตัด 2 ตัวแรก
 * ยกเว้นคำเดียวที่สั้นอยู่แล้ว (ไม่เกิน 3 ตัว เช่น "CEO") แสดงเต็ม ไม่งั้นตัดเหลือ "CE"
 * ซึ่งไม่ใช่ตำแหน่งที่ตั้งใจ
 */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0]!.slice(0, parts[0]!.length <= 3 ? 3 : 2).toUpperCase()
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
}

/**
 * ป้ายอวตารที่ตั้งไว้เองรายบัญชี ใช้แทนผลจาก initials() ตรง ๆ — initials() ตัดแค่ 2 ตัวอักษร
 * แรกของคำเดียว ซึ่งพอเจอชื่อที่ขึ้นต้นเหมือนกัน (พี่โบ๊ท/พี่ชา/พี่ซ้ง) จะได้ "พี" เหมือนกัน
 * หมดจนแยกคนไม่ออก หรือคำขาดกลางดูแปลก (จี๊ด -> จี) รายชื่อนี้เจ้าของบัญชีเลือกเองทีละคน
 * ทาง Claude/แชท ไม่ใช่กติกาอัตโนมัติ
 *
 * คีย์เป็นอีเมล ไม่ใช่ full_name เพราะ full_name แก้ไขเองได้ทีหลัง อีเมลผูกกับบัญชีตายตัวกว่า
 */
const AVATAR_OVERRIDES: Record<string, string> = {
  'admin@2klogistics.co.th': 'Admin',
  'awirut.tan@2klogistics.co.th': 'DATA',
  'transport@2klogistics.co.th': 'โบ๊ท',
  'pracha2kl@gmail.com': 'ชา',
  'ptrwd25644@gmail.com': 'แก้ว',
  '2kl.transport0013@gmail.com': 'ซ้ง',
  'admtsp2kl@gmail.com': 'จี๊ด',
  'datacenter@2klogistics.co.th': 'DATA',
}

function avatarLabel(name: string, email: string | null | undefined): string {
  if (email && AVATAR_OVERRIDES[email]) return AVATAR_OVERRIDES[email]!
  return initials(name)
}

/**
 * initials() เองไม่เคยยาวเกิน 3 ตัวอักษร จึงพอดีวงกลม 28px ที่ font-size ปกติ (10.5px) เสมอ
 * แต่ AVATAR_OVERRIDES ตั้งเองได้ยาวกว่านั้น (เช่น "Admin" 5 ตัวอักษรละติน) ซึ่งล้นวงกลมถ้าใช้
 * ขนาดเดิม — ตัวอักษรไทยที่ยาวเท่ากัน (จี๊ด, แก้ว, โบ๊ท ฯลฯ) ไม่มีปัญหานี้เพราะสระ/วรรณยุกต์
 * ซ้อนไม่กินความกว้างเพิ่ม มีแค่ละตินล้วนยาว ๆ เท่านั้นที่ต้องลดขนาดลง (วัดจริงกับตัวอักษร
 * ที่ตั้งไว้ทุกตัวแล้วด้วยหน้าจอทดสอบแยก — "Admin" ล้นที่ 10.5px พอดีที่ 9px ตัวอื่นพอดีอยู่แล้ว)
 */
function avatarFontSize(label: string): number {
  return label.length > 4 ? 9 : 10.5
}

/**
 * ย่อขนาดตัวอักษรชื่อ/อีเมลอัตโนมัติตามความยาว แทนการตัดด้วย ... เพราะบางบัญชี
 * ใช้อีเมลยาว (เช่น 2kl.transport0013@gmail.com) ต้องเห็นอีเมลเต็มเพื่อยืนยันว่า
 * เข้าระบบด้วยบัญชีที่ถูกต้อง
 *
 * ตัวเลขช่วงตัดวัดจากความกว้างจริงของคอลัมน์ในไซด์บาร์ (ไม่ใช่กะเอง — เคยกะแล้วพลาด
 * เพราะ .user-info มี flex-grow: 0 บีบพื้นที่จริงเหลือ ~137px ไม่ใช่ ~164px ที่คำนวณผิดตอนแรก)
 * แล้วทดสอบย้อนกลับกับอีเมลจริงทั้ง 7 บัญชี เผื่อระยะขอบไว้อย่างน้อย ~0.8px ทุกกรณี
 */
function fitFontSize(text: string): number {
  const len = text.length
  if (len <= 17) return 13
  if (len <= 20) return 11
  return 9
}

function Tab({
  to,
  icon,
  children,
  count,
  replace,
}: {
  to: string
  icon: ReactNode
  children: ReactNode
  count?: number
  replace?: boolean
}) {
  return (
    <NavLink to={to} replace={replace} className={({ isActive }) => (isActive ? 'active' : '')}>
      {icon}
      <span>{children}</span>
      {count !== undefined && count > 0 && <span className="count">{fmtNum(count)}</span>}
    </NavLink>
  )
}

/**
 * จำนวนคนขับสถานะ active/probation ที่ยังไม่เคยถูกประเมิน — นับตามสถานะ
 * ในระบบล้วน ๆ ไม่กรองด้วยความเคลื่อนไหวล่าสุดอีกต่อไป เพราะสถานะคือสิ่งที่
 * คนตัดสินใจเองอยู่แล้ว (พักงาน/ห้ามใช้งานเมื่อไม่ได้ใช้งานจริง) ถ้ายังนับซ้อน
 * ด้วยเงื่อนไขวันที่อีกชั้น ตัวเลขจะไม่ตรงกับความหมายของคำว่า "active" ที่ระบบ
 * ยึดถือ ต้องใช้เงื่อนไขเดียวกับค่าเริ่มต้นของหน้า /pending เสมอ ไม่งั้นตัวเลข
 * จะไม่ตรงกันข้ามหน้า
 */
function usePendingCount() {
  const { data } = useQuery({
    queryKey: ['pending-count'],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('drivers_pending_review')
        .select('id', { count: 'exact' })
        .limit(1)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 2 * 60_000,
  })
  return data
}

function useBlacklistCount() {
  const { data } = useQuery({
    queryKey: ['blacklist-count'],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('driver_directory')
        .select('id', { count: 'exact' })
        .eq('status', 'blacklisted')
        .limit(1)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 2 * 60_000,
  })
  return data
}

function useSuspendedCount() {
  const { data } = useQuery({
    queryKey: ['suspended-count'],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('driver_directory')
        .select('id', { count: 'exact' })
        .eq('status', 'inactive')
        .limit(1)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 2 * 60_000,
  })
  return data
}

/**
 * จำนวน พขร. ที่ปักหมุดไว้ — ต่างจาก 3 hook นับด้านบนตรงที่ไม่ต้อง .eq() กรอง user เอง
 * เพราะ RLS ของ driver_favorites (0034_driver_favorites.sql) กรองให้อัตโนมัติอยู่แล้วว่า
 * select เห็นแค่แถวของตัวเอง (user_id = auth.uid())
 */
function useFavoriteCount() {
  const { data } = useQuery({
    queryKey: ['favorite-count'],
    queryFn: async () => {
      const { count, error } = await supabase
        .from('driver_favorites')
        .select('driver_id', { count: 'exact' })
        .limit(1)
      if (error) throw error
      return count ?? 0
    },
    staleTime: 2 * 60_000,
  })
  return data
}

// replace: กดจากเมนูเลื่อนออก (มือถือ) — แทนที่รายการประวัติที่เปิดเมนูไว้ ปุ่มย้อนกลับจะได้ไม่เจอหน้าเดิมซ้ำ
function NavLinks({ replace }: { replace?: boolean }) {
  const { canSeeActivityLog } = useAuth()
  const pending = usePendingCount()
  const suspended = useSuspendedCount()
  const blacklisted = useBlacklistCount()
  const favorites = useFavoriteCount()
  return (
    <nav className="nav" aria-label="เมนูหลัก">
      <Tab replace={replace} to="/drivers" icon={<IconUsers />}>
        รายชื่อ พขร.
      </Tab>
      <Tab replace={replace} to="/favorites" icon={<IconPin />} count={favorites}>
        พขร. ประจำของฉัน
      </Tab>
      <Tab replace={replace} to="/find" icon={<IconTarget />}>
        หา พขร. เพื่อเข้ารับงาน
      </Tab>
      <Tab replace={replace} to="/pending" icon={<IconStar />} count={pending}>
        รอประเมิน
      </Tab>
      <Tab replace={replace} to="/suspended" icon={<IconPause />} count={suspended}>
        พักงาน
      </Tab>
      <Tab replace={replace} to="/blacklist" icon={<IconBan />} count={blacklisted}>
        แบล็คลิสต์
      </Tab>
      <Tab replace={replace} to="/jobs/new" icon={<IconTruck />}>
        บันทึกงาน
      </Tab>
      <Tab replace={replace} to="/upload" icon={<IconUpload />}>
        อัปโหลดไฟล์
      </Tab>
      {canSeeActivityLog && (
        <Tab replace={replace} to="/activity-log" icon={<IconClock />}>
          บันทึกกิจกรรม
        </Tab>
      )}
    </nav>
  )
}

/**
 * แถบเมนูล่างจอ (มือถือ/แท็บเล็ต) — 4 หน้าที่ใช้บ่อยอยู่ใต้นิ้วโป้ง ที่เหลือ (รวมสลับธีม บัญชี
 * ออกจากระบบ) อยู่ในแถบข้างที่ปุ่ม "เมนู" เลื่อนออกมา
 */
function TabBar({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const pending = usePendingCount()
  // หน้าที่ไม่มีในแถบล่าง (พักงาน แบล็คลิสต์ ฯลฯ) — ให้ปุ่มเมนูขึ้นสีแทน จะได้รู้ว่าอยู่หน้าไหน
  const { pathname } = useLocation()
  const inMenu = !['/drivers', '/find', '/favorites', '/pending'].some((p) => pathname.startsWith(p))
  return (
    <nav className="tabbar" aria-label="เมนูลัด">
      <Tab to="/drivers" icon={<IconUsers size={22} />}>
        รายชื่อ
      </Tab>
      <Tab to="/find" icon={<IconTarget size={22} />}>
        หา พขร.
      </Tab>
      <Tab to="/favorites" icon={<IconPin size={22} />}>
        ประจำ
      </Tab>
      <Tab to="/pending" icon={<IconStar size={22} />} count={pending}>
        รอประเมิน
      </Tab>
      <button type="button" className={menuOpen || inMenu ? 'active' : ''} onClick={onMenu} aria-expanded={menuOpen}>
        <IconMenu size={22} />
        <span>เมนู</span>
      </button>
    </nav>
  )
}

/**
 * หน้าจอตอนเปิดแอป — ช่วงที่ยังไม่รู้ว่ามี session อยู่หรือไม่ จึงยังตัดสินใจไม่ได้
 * ว่าจะวาดโครงหน้าหลักหรือหน้าเข้าสู่ระบบ
 *
 * เป็นหน้าจอแรกที่ผู้ใช้เห็นทุกครั้งที่เปิดระบบ เดิมเป็น spinner ขนาด 15px ลอยอยู่
 * กลางพื้นที่ว่างทั้งจอซึ่งดูเหมือนหน้าค้างมากกว่าหน้ากำลังโหลด จึงใส่โลโก้กับชื่อ
 * ระบบกำกับให้รู้ว่ากำลังเข้าระบบอะไรอยู่ และใช้แถบความคืบหน้าแทนวงกลมหมุน
 */
// หน้าโหลดจริงอยู่ใน index.html (#splash) — ตรงนี้แค่ค้างมันไว้ระหว่างยังไม่รู้ session/profile
function BootScreen({ status }: { status: string }) {
  useSplash(status)
  return null
}

function Shell() {
  const { session, profile, loading, canSeeActivityLog, signOut, businessLine, switchLine, profileError, retryProfile } =
    useAuth()

  // เปลี่ยนบัญชีในแท็บเดิม (ออกแล้วเข้าด้วยบัญชีอื่น) ต้องล้างแคชข้อมูลทิ้งทั้งหมด — แคชถูกเก็บด้วย
  // key ที่ไม่มีตัวผู้ใช้ เช่น ['customers'] ไม่ล้างจะเห็นข้อมูลของบัญชีก่อนหน้า (อาจเป็นอีกฝั่ง)
  // จนกว่าแคชจะหมดอายุ ฐานข้อมูลไม่ได้ส่งข้อมูลข้ามฝั่งให้ แต่ของที่ค้างในเครื่องก็ต้องไม่โชว์
  const qc = useQueryClient()
  // มือถือ: แถบข้างกลายเป็นเมนูเลื่อนออกจากซ้าย — เปิดแล้วเพิ่มรายการประวัติไว้หนึ่งชั้น ปุ่มย้อนกลับ
  // ของ Android จึงปิดเมนูแทนการออกจากหน้า (แบบแอปทั่วไป) ปิดด้วยวิธีอื่นก็ย้อนชั้นนั้นทิ้งด้วย
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  const openMenu = () => {
    history.pushState(history.state, '')
    setMenuOpen(true)
  }
  const closeMenu = () => history.back() // popstate ด้านล่างปิดให้
  useEffect(() => setMenuOpen(false), [pathname]) // กดเมนูไปหน้าอื่น (replace ทับชั้นที่เพิ่มไว้แล้ว)
  useEffect(() => {
    if (!menuOpen) return
    const onPop = () => setMenuOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && history.back()
    window.addEventListener('popstate', onPop)
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [menuOpen])
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const uid = session?.user?.id
  const lastUid = useRef(uid)
  useEffect(() => {
    if (lastUid.current !== uid) qc.clear()
    lastUid.current = uid
  }, [uid, qc])

  // ซ่อมแถว พขร. ที่พ้นกำหนดพักงานแล้วให้กลับเป็น "ใช้งาน" จริง ๆ ในตาราง (ไม่ใช่แค่
  // คำนวณสดตอน query) ครั้งเดียวตอนเข้าแอป — fire-and-forget ไม่บล็อกหน้าจอ ไม่ต้อง
  // สนใจผลลัพธ์หรือ error เพราะความถูกต้องที่ผู้ใช้เห็นมาจาก driver_effective_status()
  // ในตัว view/ฟังก์ชันค้นหาอยู่แล้วเสมอ ไม่ว่าฟังก์ชันนี้จะถูกเรียกสำเร็จหรือไม่ก็ตาม
  // ฟังก์ชันนี้แค่ทำให้แถวจริงกับประวัติไม่ค้างเป็นสถานะเก่าเรื่อย ๆ เฉย ๆ
  // โหมดทดลองไม่มีฐานข้อมูลจริงให้ซ่อม จึงข้ามไปเลย ไม่ต้องยิง rpc ที่รู้อยู่แล้วว่าไม่รองรับ
  useEffect(() => {
    if (IS_DEMO || !session) return
    void supabase.rpc('fn_expire_driver_suspensions').then(({ error }) => {
      if (error) console.warn('ซ่อมสถานะพักงานที่พ้นกำหนดไม่สำเร็จ (ไม่กระทบการใช้งาน):', error.message)
    })
  }, [session])

  // ข้อมูลสด: ฐานข้อมูลส่งสัญญาณทุกครั้งที่มีคนแก้ข้อมูล (migration 0048) → ดึงหน้าที่เปิดอยู่ใหม่
  // สัญญาณถี่ ๆ (นำเข้าไฟล์) ถูกรวบให้ดึงไม่เกินทุก 2 วินาที ไม่ดึงลิงก์รูปเอกสารใหม่ (ลิงก์เดิมยังใช้ได้
  // ดึงใหม่ = รูปกะพริบ) หลุดแล้วต่อกลับได้ (มือถือพักแอป/เน็ตหลุด) ดึงใหม่หนึ่งรอบ เผื่อพลาดสัญญาณ
  useEffect(() => {
    if (IS_DEMO || !uid) return
    let timer: number | undefined
    let joined = false
    const refresh = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'driver-document-url' })
      }, 2000)
    }
    const ch = supabase
      .channel('data-changes', { config: { private: true } })
      .on('broadcast', { event: 'changed' }, refresh)
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return
        if (joined) refresh()
        joined = true
      })
    return () => {
      clearTimeout(timer)
      void supabase.removeChannel(ch)
    }
  }, [uid, qc])

  if (loading && !session) return <BootScreen status="กำลังตรวจสอบการเข้าสู่ระบบ…" />

  if (!session) return <Login />

  if (profileError && !loading) {
    return (
      <main className="page" style={{ maxWidth: 520, paddingTop: 80 }}>
        <div className="card card-pad">
          <h1 style={{ fontSize: 19, marginTop: 0 }}>โหลดข้อมูลบัญชีไม่สำเร็จ</h1>
          <p className="muted" style={{ fontSize: 14 }}>
            ตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่อีกครั้ง ({profileError})
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={retryProfile}>
              ลองใหม่
            </button>
            <button className="btn" onClick={() => void signOut()}>
              ออกจากระบบ
            </button>
          </div>
        </div>
      </main>
    )
  }

  // บัญชีที่ถูกปิดใช้งานยังล็อกอินผ่าน (Supabase Auth ไม่รู้จักคอลัมน์ is_active ของเรา)
  // และยังอ่านข้อมูลได้ตาม policy ที่เปิดให้ authenticated ทุกคน — ต้องกันที่นี่
  // ส่วนสิทธิ์ "เขียน" ฐานข้อมูลกันให้อยู่แล้วผ่าน has_role() ที่เช็ค is_active
  if (profile && !profile.is_active) {
    return (
      <main className="page" style={{ maxWidth: 520, paddingTop: 80 }}>
        <div className="card card-pad">
          <h1 style={{ fontSize: 19, marginTop: 0 }}>บัญชีนี้ถูกปิดใช้งาน</h1>
          <p className="muted" style={{ fontSize: 14 }}>
            บัญชี {session.user.email} ถูกระงับการใช้งานโดยผู้ดูแลระบบ
            ติดต่อผู้ดูแลระบบหากคิดว่าเป็นความผิดพลาด
          </p>
          <button className="btn btn-primary" onClick={() => void signOut()}>
            ออกจากระบบ
          </button>
        </div>
      </main>
    )
  }

  // ยืนยันฝั่งทุกครั้งที่เข้าใช้งาน (ไม่รู้ฝั่ง = ไม่มี profile ข้ามไป ฐานข้อมูลไม่ส่งอะไรให้อยู่แล้ว)
  if (!IS_DEMO && !isLineConfirmed(session.user.id)) {
    if (loading) return <BootScreen status="กำลังเตรียมข้อมูลบัญชี…" />
    if (businessLine) {
      const uid = session.user.id
      return (
        <LineConfirm
          uid={uid}
          line={businessLine}
          email={session.user.email ?? ''}
          onConfirm={async (chosen) => {
            if (chosen !== businessLine) {
              await switchLine(chosen)
              qc.clear() // ข้อมูลที่แคชไว้เป็นของฝั่งเดิม
            }
            markLineConfirmed(uid)
            rerender()
          }}
          onCancel={signOut}
        />
      )
    }
  }

  // โชว์อีเมลเป็นหลัก ไม่ใช่ full_name — full_name เป็นแค่ชื่อเล่นสั้น ๆ (เช่น "พี่ซ้ง")
  // ผู้ใช้ต้องเห็นอีเมลเต็มเพื่อยืนยันว่ากำลังใช้บัญชีไหนอยู่ ชื่อเล่นไปโชว์เป็น title
  // (hover เห็น) แทน ไม่ได้หายไปไหน
  const displayName = session.user.email ?? profile?.full_name ?? '?'
  const avatar = avatarLabel(profile?.full_name ?? displayName, session.user.email)

  return (
    <div className="app">
      {IS_DEMO && (
        <div className="demo-bar">
          โหมดทดลอง — ข้อมูลจริง 7,556 เที่ยวอ่านจากไฟล์ในเครื่อง ยังไม่ได้ต่อฐานข้อมูล
          สิ่งที่บันทึกจะหายเมื่อรีเฟรช
        </div>
      )}

      <div className="shell">
        {menuOpen && <div className="drawer-backdrop" onClick={closeMenu} />}
        <aside
          className={menuOpen ? 'sidebar open' : 'sidebar'}
          // แตะเมนูของหน้าที่เปิดอยู่แล้ว — แค่ปิดเมนู ไม่ต้องเปลี่ยนหน้า
          onClickCapture={(e) => {
            const a = (e.target as HTMLElement).closest('a')
            if (menuOpen && a && new URL(a.href).pathname === pathname) {
              e.preventDefault()
              closeMenu()
            }
          }}
        >
          <div className="brand-mark">
            <img className="logo" src="/logo-sidebar.png" alt="" aria-hidden="true" />
            <span className="txt">
              <b>
                <span className="accent">2K</span> Driver Profile
              </b>
              {businessLine && <LineBadge line={businessLine} />}
            </span>
          </div>

          <NavLinks replace={menuOpen} />

          <div className="sidebar-foot">
            <div style={{ marginBottom: 14 }}>
              <ThemeToggle />
            </div>
            <div className="account-card">
              <div className="user-card">
                <span className="user-avatar" aria-hidden="true" style={{ fontSize: avatarFontSize(avatar) }}>
                  {avatar}
                </span>
                <span className="user-info">
                  <b
                    style={{ fontSize: fitFontSize(displayName) }}
                    title={profile?.full_name ?? undefined}
                  >
                    {displayName}
                  </b>
                  {profile && (
                    <span className="badge brand">{roleLabel(profile.role, profile.email)}</span>
                  )}
                </span>
              </div>
              <button
                className="signout"
                onClick={() => {
                  setMenuOpen(false) // ไม่งั้นหน้า login ค้าง overflow: hidden ที่เมนูตั้งไว้
                  void signOut()
                }}
              >
                <IconLogout size={14} />
                ออกจากระบบ
              </button>
            </div>
          </div>
        </aside>

        <div className="main-col">
          <header className="topbar">
            <div className="brand-mark" style={{ padding: 0 }}>
              <img className="logo" src="/logo-sidebar.png" alt="" aria-hidden="true" />
              <b className="topbar-title">
                <span className="accent">2K</span> Driver Profile
              </b>
            </div>
            {businessLine && <LineBadge line={businessLine} />}
          </header>

          <Routes>
            <Route path="/" element={<Navigate to="/drivers" replace />} />
            <Route path="/drivers" element={<Drivers />} />
            <Route path="/drivers/:id" element={<DriverProfile />} />
            <Route path="/favorites" element={<MyFavorites />} />
            <Route path="/find" element={<FindDriver />} />
            <Route path="/pending" element={<PendingRatings />} />
            <Route path="/suspended" element={<Suspended />} />
            <Route path="/blacklist" element={<Blacklist />} />
            <Route path="/jobs/new" element={<NewJob />} />
            <Route path="/upload" element={<Upload />} />
            <Route
              path="/upload/id-cards"
              element={ID_CARD_IMPORT_ENABLED ? <IdCardImport /> : <Navigate to="/upload" replace />}
            />
            <Route
              path="/activity-log"
              element={
                // ต้องรอ profile โหลดก่อนตัดสินสิทธิ์ — ถ้า redirect ทันทีตอน loading
                // ยังเป็น true (เช่น รีเฟรชหน้าตรง /activity-log) แอดมินจะโดนเด้งออก
                // ไปหน้า /drivers ก่อนที่ role จะโหลดเสร็จด้วยซ้ำ
                loading ? (
                  <div className="empty" style={{ paddingTop: 120 }}>
                    <span className="spinner" /> กำลังโหลด…
                  </div>
                ) : canSeeActivityLog ? (
                  <ActivityLog />
                ) : (
                  <Navigate to="/drivers" replace />
                )
              }
            />
            <Route path="*" element={<Navigate to="/drivers" replace />} />
          </Routes>
        </div>
      </div>
      <TabBar menuOpen={menuOpen} onMenu={menuOpen ? closeMenu : openMenu} />
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  )
}
