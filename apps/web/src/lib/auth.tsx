import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { clearLineConfirmed } from '../components/LineConfirm'
import { supabase } from './supabase'
import { useSessionTracking } from './sessionTracking'
import type { AppRole, BusinessLine, Profile } from '../types/database'

// ต้องตรงกับ allowlist ใน supabase/migrations/0021_activity_log_allowlist.sql เป๊ะ
// (ฝั่งนี้แค่ซ่อนเมนู ตัวบังคับจริงอยู่ที่ view ชั้นเดียวกันกับที่นั่น)
const ACTIVITY_LOG_EMAILS = [
  'kritpat.t@2klogistics.co.th',
  'awirut.tan@2klogistics.co.th',
  'datacenter@2klogistics.co.th',
]

interface AuthState {
  session: Session | null
  profile: Profile | null
  loading: boolean
  /** สิทธิ์จริงบังคับที่ฐานข้อมูลด้วย RLS — ค่านี้ใช้แค่ซ่อนปุ่มที่กดไปก็ไม่ผ่านอยู่ดี */
  can: (...roles: AppRole[]) => boolean
  /** บันทึกกิจกรรมจำกัดเฉพาะ 3 อีเมล ไม่ผูกกับ role — แยกจาก can() เพราะเช็คคนละแบบ */
  canSeeActivityLog: boolean
  /** ฝั่งของบัญชี — null ระหว่างยังโหลด profile ไม่เสร็จ (ห้ามเดาเป็น B2B: งานที่บันทึกตอนนั้น
   *  จะถูกตีตราผิดฝั่ง ฐานข้อมูลปฏิเสธอยู่ดี แต่ไม่ควรให้ไปถึงตรงนั้น) */
  businessLine: BusinessLine | null
  /** โหลด profile ไม่สำเร็จ (เน็ตหลุด/5xx) — แยกจาก "ไม่มี profile" เพื่อให้มีปุ่มลองใหม่
   *  แทนที่จะเปิดแอปแบบสิทธิ์หายทั้งหมดและข้ามการถามฝั่ง */
  profileError: string | null
  retryProfile: () => void
  /** เลือกฝั่ง (เฉพาะบัญชีใน line_switchers — 0044) ย้าย profiles.business_line ที่ฐานข้อมูล */
  switchLine: (line: BusinessLine) => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  // uid ที่โหลด profile เสร็จแล้ว — กันจังหวะหลัง signIn ที่ session มาแล้วแต่ effect โหลด profile
  // ยังไม่ทันตั้ง loading=true (มีหนึ่ง render ที่ loading=false ทั้งที่ยังไม่รู้ profile/ฝั่ง)
  const [loadedUid, setLoadedUid] = useState<string | null>(null)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // บันทึกเวลาเข้า/ออกระบบลง user_activity_sessions — โผล่เป็นประเภทกิจกรรม "เข้าใช้งานระบบ"
  // ในหน้าบันทึกกิจกรรม (0035_user_activity_sessions.sql)
  const { markLoggedOut } = useSessionTracking(session?.user?.id)

  useEffect(() => {
    let alive = true

    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return
      setSession(data.session)
      if (!data.session) setLoading(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (!next) {
        setProfile(null)
        // ไม่ reset จะได้ loading=false ทันทีตอนล็อกอินกลับเป็น uid เดิม — แอปเต็มกะพริบก่อนถามฝั่ง
        setLoadedUid(null)
        setLoading(false)
      }
    })

    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    const uid = session?.user?.id
    if (!uid) return
    let alive = true
    setLoading(true)
    setProfileError(null)

    // ต้องมี catch เสมอ — ถ้าคำสั่งนี้ล้มเหลว (เน็ตหลุดจังหวะเปิดแอป) แล้วไม่จับไว้
    // setLoading(false) จะไม่ถูกเรียก ผู้ใช้จะค้างอยู่กับหน้าจอที่ยังไม่รู้สิทธิ์ตัวเอง
    // ตลอดไป (เมนูที่ต้องใช้สิทธิ์หายหมด และหน้าที่กันด้วย role จะหมุนไม่จบ)
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', uid)
          .maybeSingle()
        if (!alive) return
        if (error) throw error
        setProfile((data as Profile | null) ?? null)
      } catch (e) {
        if (!alive) return
        console.error('[auth] โหลดข้อมูลผู้ใช้ไม่สำเร็จ', e)
        setProfile(null)
        setProfileError(e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e))
      } finally {
        if (alive) {
          setLoadedUid(uid)
          setLoading(false)
        }
      }
    })()

    return () => {
      alive = false
    }
    // ผูกกับ id อย่างเดียว — ผูกกับ object session.user ด้วยจะยิงซ้ำทุกครั้งที่
    // supabase ต่ออายุ token เพราะได้ object ใหม่ทั้งที่เป็นคนเดิม
  }, [session?.user?.id, reloadKey])

  const value = useMemo<AuthState>(
    () => ({
      session,
      profile,
      loading: loading || (!!session && loadedUid !== session.user.id),
      can: (...roles) => (profile ? roles.includes(profile.role) : false),
      canSeeActivityLog: !!profile?.email && ACTIVITY_LOG_EMAILS.includes(profile.email.toLowerCase()),
      businessLine: profile?.business_line ?? null,
      profileError,
      retryProfile: () => setReloadKey((k) => k + 1),
      switchLine: async (line) => {
        const { error } = await supabase.rpc('set_my_line', { p_line: line })
        if (error) throw error
        setProfile((p) => (p ? { ...p, business_line: line } : p))
      },
      signOut: async () => {
        // บันทึก logout_at ก่อนตัด session จริง — ได้เวลาออกที่แม่นยำสำหรับคนที่กดออกเองจริง ๆ
        // (ทำก่อน signOut เสมอ เพราะ signOut แล้ว session หาย ไม่มีสิทธิ์ update แถวตัวเองอีก)
        await markLoggedOut()
        clearLineConfirmed() // เข้าใหม่ต้องถามฝั่งอีกครั้ง
        await supabase.auth.signOut()
      },
    }),
    [session, profile, loading, loadedUid, profileError, markLoggedOut],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth ต้องอยู่ภายใน AuthProvider')
  return v
}
