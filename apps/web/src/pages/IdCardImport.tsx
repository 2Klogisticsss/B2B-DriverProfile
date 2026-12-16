import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../lib/auth'
import { IS_DEMO, supabase } from '../lib/supabase'
import { fmtNum } from '../lib/format'
import LineBadge from '../components/LineBadge'
import { useWakeLock } from '../hooks/useWakeLock'
import { IconArrowLeft, IconDownload, IconFile } from '../components/icons'
import {
  baseName,
  buildPlan,
  CardCsvError,
  DOC_BUCKET,
  objectPath,
  readCardCsv,
  reportCsv,
  STATUS_LABEL,
  toJpeg,
  type CardRow,
  type DbAlias,
  type DbDriver,
  type DbPrivate,
  type PlanItem,
  type PlanOptions,
  type PlanStatus,
} from '../lib/idCardImport'

type Stage = 'idle' | 'loading' | 'preview' | 'importing' | 'done'
type Result = { ok: boolean; message: string }

const PAGE = 1000
const CONCURRENCY = 4
const SHOW_STEP = 200
const TABS: PlanStatus[] = ['ready', 'suggest', 'nothing', 'skip']
const VIA_LABEL = { national_id: 'เลขบัตร', name: 'ชื่อ', alias: 'ชื่อสะกดอื่น', similar: 'ชื่อใกล้เคียง' } as const

/** ดึงทุกแถว (PostgREST ส่งครั้งละไม่เกิน 1000) — RLS กรองให้เหลือเฉพาะฝั่งที่ล็อกอินอยู่ */
async function fetchAll<T>(table: string, columns: string, orderBy: string[]): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    // เรียงด้วยคีย์ที่ไม่ซ้ำเสมอ — เรียงด้วยคอลัมน์ที่ซ้ำได้ แบ่งหน้าแล้วแถวอาจหล่น/ซ้ำข้ามหน้า
    let q = supabase.from(table).select(columns)
    for (const col of orderBy) q = q.order(col)
    const { data, error } = await q.range(from, from + PAGE - 1)
    if (error) throw new Error(`อ่าน ${table} ไม่สำเร็จ: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

function translate(msg: string): string {
  if (msg.includes('row-level security')) return 'ไม่มีสิทธิ์ — นำเข้าได้เฉพาะ hr หรือ admin'
  if (msg.includes('mime') || msg.includes('Payload too large')) return 'ระบบไม่รับไฟล์นี้ (ต้องเป็น JPEG ≤ 5 MB)'
  return msg
}

export default function IdCardImport() {
  const { can, loading: authLoading, businessLine } = useAuth()
  const qc = useQueryClient()
  const allowed = can('admin', 'hr') && businessLine !== null && !IS_DEMO

  const [stage, setStage] = useState<Stage>('idle')
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<CardRow[]>([])
  const [files, setFiles] = useState<Map<string, File>>(new Map())
  const [db, setDb] = useState<{ drivers: DbDriver[]; aliases: DbAlias[]; privates: DbPrivate[] } | null>(null)
  const [opts, setOpts] = useState<PlanOptions>({ replaceImages: false, useUnknownDocs: false })
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const [tab, setTab] = useState<PlanStatus>('ready')
  const [shown, setShown] = useState(SHOW_STEP)
  const [results, setResults] = useState<Map<string, Result>>(new Map())
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const stopRef = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useWakeLock(stage === 'importing')

  // React ยังไม่มี prop ชนิดนี้ — ต้องตั้งเองเพื่อให้เลือกได้ทั้งโฟลเดอร์
  useEffect(() => {
    inputRef.current?.setAttribute('webkitdirectory', '')
    inputRef.current?.setAttribute('directory', '')
  }, [stage])

  const plan = useMemo(
    () => (db ? buildPlan(rows, files, db.drivers, db.aliases, db.privates, opts) : []),
    [rows, files, db, opts],
  )
  const counts = useMemo(() => {
    const c: Record<PlanStatus, number> = { ready: 0, suggest: 0, nothing: 0, skip: 0 }
    for (const it of plan) c[it.status]++
    return c
  }, [plan])
  const toImport = useMemo(
    () => plan.filter((it) => it.status === 'ready' || (it.status === 'suggest' && confirmed.has(it.key))),
    [plan, confirmed],
  )
  const imageCount = toImport.filter((it) => it.file).length
  const idCount = toImport.filter((it) => it.writeNationalId).length

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const list = [...(e.target.files ?? [])]
    e.target.value = ''
    if (!list.length) return
    setError(null)
    setStage('loading')
    try {
      const csvs = list.filter((f) => f.name.toLowerCase().endsWith('.csv'))
      const csv =
        csvs.find((f) => f.name.normalize('NFC') === 'ข้อมูลพร้อมใช้.csv'.normalize('NFC')) ??
        csvs.find((f) => !f.name.normalize('NFC').startsWith('ต้องตรวจ'))
      if (!csv) throw new CardCsvError('ไม่พบไฟล์ ข้อมูลพร้อมใช้.csv ในโฟลเดอร์ที่เลือก')
      const parsed = readCardCsv(await csv.text())

      // รูปในโฟลเดอร์ "ต้องตรวจ" ยังอ่านเลขไม่ได้ — ไม่เอามาใช้แม้ชื่อไฟล์จะตรง
      const imgs = new Map<string, File>()
      for (const f of list) {
        if (!/\.(webp|jpe?g|png)$/i.test(f.name)) continue
        const rel = (f.webkitRelativePath || f.name).normalize('NFC')
        if (rel.split('/').includes('ต้องตรวจ'.normalize('NFC'))) continue
        imgs.set(baseName(f.name), f)
      }

      const [drivers, aliases, privates] = await Promise.all([
        fetchAll<DbDriver>('drivers', 'id, full_name', ['id']),
        fetchAll<DbAlias>('driver_aliases', 'driver_id, alias_name', ['driver_id', 'alias_name']),
        fetchAll<DbPrivate>('driver_private', 'driver_id, national_id, id_card_path, driver_license_path', ['driver_id']),
      ])
      setRows(parsed)
      setFiles(imgs)
      setDb({ drivers, aliases, privates })
      setConfirmed(new Set())
      setResults(new Map())
      setTab('ready')
      setShown(SHOW_STEP)
      setStage('preview')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStage('idle')
    }
  }

  /** เลขบัตรปัจจุบันในระบบของ พขร. คนนี้ — ต้องว่างหรือเท่ากับเลขที่ตรวจไว้ ไม่งั้นหยุดทันที */
  async function assertIdentity(driverId: string, expectNid: string | null): Promise<void> {
    const { data, error } = await supabase
      .from('driver_private')
      .select('national_id')
      .eq('driver_id', driverId)
      .maybeSingle()
    if (error) throw error
    const cur = (data?.national_id ?? '').replace(/\D/g, '') || null
    if (cur && cur !== expectNid) throw new Error('เลขบัตรในระบบถูกแก้เป็นเลขอื่นระหว่างนี้ — ไม่นำเข้า')
  }

  /**
   * ตัวอย่างที่เห็นตอนตรวจอาจเก่าแล้ว (อีกคนแก้ระหว่างนี้) — ทุกรายการจึงอ่านค่าล่าสุดก่อนเขียน:
   * - เลขบัตรของ พขร. คนนี้ต้องยังว่างหรือเท่ากับเลขที่ตรวจไว้ (ตรวจซ้ำอีกรอบก่อนบันทึกที่อยู่รูป)
   * - เลขที่จะเขียนต้องไม่อยู่กับ พขร. คนอื่นในฝั่งนี้ (คนเดียวกันมีได้ฝั่งละโปรไฟล์ จึงไม่บังคับข้ามฝั่ง)
   * - เขียนเลขแบบมีเงื่อนไข "ยังว่างอยู่" ที่ฐานข้อมูล
   * - อัปรูปแบบไม่ทับ (upsert: false) เว้นแต่ผู้ใช้ติ๊กทับรูปเดิม
   * งานของ พขร. คนเดียวกันรันต่อกันในคิวเดียว (runImport) และงานที่เขียนเลขรันก่อนเสมอ
   */
  async function importOne(it: PlanItem, replaceImages: boolean): Promise<void> {
    const driverId = it.driver!.id
    await assertIdentity(driverId, it.expectNid)

    const pathCol = it.slot === 'id_card' ? 'id_card_path' : 'driver_license_path'
    if (it.file && it.slot && !replaceImages) {
      const { data: cur, error } = await supabase
        .from('driver_private')
        .select('id_card_path, driver_license_path')
        .eq('driver_id', driverId)
        .maybeSingle()
      if (error) throw error
      if (cur?.[pathCol]) throw new Error('มีคนอัปรูปให้คนนี้ระหว่างนี้แล้ว — ไม่ทับ')
    }

    if (it.writeNationalId) {
      const { data: taken, error: takenErr } = await supabase
        .from('driver_private')
        .select('driver_id')
        .eq('national_id', it.writeNationalId)
        .neq('driver_id', driverId)
        .limit(1)
      if (takenErr) throw takenErr
      if (taken?.length) throw new Error('เลขบัตรนี้ถูกบันทึกให้ พขร. คนอื่นในฝั่งนี้แล้ว — ไม่นำเข้า')

      // สร้างแถวเปล่าถ้ายังไม่มี (ไม่แตะแถวเดิม) แล้วเขียนเลขเฉพาะตอนที่ยังว่างจริง ๆ
      const { error: insErr } = await supabase
        .from('driver_private')
        .upsert({ driver_id: driverId }, { onConflict: 'driver_id', ignoreDuplicates: true })
      if (insErr) throw insErr
      const { data, error } = await supabase
        .from('driver_private')
        .update({ national_id: it.writeNationalId })
        .eq('driver_id', driverId)
        .or('national_id.is.null,national_id.eq.')
        .select('driver_id')
      if (error) throw error
      if (!data?.length) {
        // ไม่มีแถวถูกแก้: อาจมีคนเขียนเลขเดียวกันไปแล้ว (ถือว่าสำเร็จ) หรือเลขอื่น/ไม่มีสิทธิ์
        const { data: again } = await supabase
          .from('driver_private')
          .select('national_id')
          .eq('driver_id', driverId)
          .maybeSingle()
        if (!again) throw new Error('row-level security')
        if ((again.national_id ?? '').replace(/\D/g, '') !== it.writeNationalId) {
          throw new Error('เลขบัตรในระบบถูกแก้เป็นเลขอื่นระหว่างนี้ — ไม่นำเข้า')
        }
      }
    }

    if (it.file && it.slot) {
      // แปลงรูปให้เสร็จก่อน แล้วค่อยตรวจตัวตนซ้ำทันทีก่อนส่งไฟล์ — ช่วงที่ข้อมูลอาจเปลี่ยนเหลือแค่ระหว่างอัป
      const blob = await toJpeg(it.file)
      const key = objectPath(driverId, it.slot)
      await assertIdentity(driverId, it.expectNid)
      let { error: upErr } = await supabase.storage
        .from(DOC_BUCKET)
        .upload(key, blob, { contentType: 'image/jpeg', upsert: replaceImages })
      if (upErr && /exist|duplicate|409/i.test(upErr.message)) {
        // มีไฟล์ค้างที่ key นี้แต่ในระบบยังไม่ได้ผูกรูปไว้ = รอบก่อนอัปสำเร็จแต่บันทึกที่อยู่ไม่ทัน
        // (เน็ตหลุด/ปิดหน้า) ไฟล์นั้นไม่มีใครใช้อยู่ ทับได้เลยเพื่อให้นำเข้าต่อได้โดยไม่ต้องติ๊กทับรูป
        const { data: cur, error } = await supabase
          .from('driver_private')
          .select('id_card_path, driver_license_path')
          .eq('driver_id', driverId)
          .maybeSingle()
        if (error) throw error
        if (cur?.[pathCol]) throw new Error('มีคนอัปรูปให้คนนี้ระหว่างนี้แล้ว — ไม่ทับ')
        ;({ error: upErr } = await supabase.storage
          .from(DOC_BUCKET)
          .upload(key, blob, { contentType: 'image/jpeg', upsert: true }))
      }
      if (upErr) throw upErr
      // ตรวจตัวตนซ้ำก่อนผูกรูปเข้ากับ พขร. — ระหว่างอัปอาจมีคนเขียนเลขอื่นลงมา
      await assertIdentity(driverId, it.expectNid)
      // .select() เสมอ: RLS ปฏิเสธแบบเงียบ ๆ (แก้ได้ 0 แถว) ไม่ส่ง error กลับมา
      // upsert ส่งเฉพาะคอลัมน์รูป — คอลัมน์อื่นของแถวเดิม (บัญชีธนาคาร ที่อยู่ เลขบัตร) ไม่ถูกแตะ
      const { data, error } = await supabase
        .from('driver_private')
        .upsert({ driver_id: driverId, [pathCol]: key }, { onConflict: 'driver_id' })
        .select('driver_id')
      if (error) throw error
      if (!data?.length) throw new Error('row-level security')
    }
  }

  async function runImport() {
    const replace = opts.replaceImages
    // หนึ่งคิวย่อยต่อ พขร. หนึ่งคน — งานเขียนเลขบัตรขึ้นก่อน งานรูปตามหลัง ไม่มีสองงานของคนเดียวกัน
    // วิ่งพร้อมกัน; ถ้างานเลขบัตรล้ม งานรูปของคนนั้นที่เหลือจะไม่ทำ
    const byDriver = new Map<string, PlanItem[]>()
    for (const it of toImport) byDriver.set(it.driver!.id, [...(byDriver.get(it.driver!.id) ?? []), it])
    const queue = [...byDriver.values()].map((list) =>
      [...list].sort((a, b) => Number(!!b.writeNationalId) - Number(!!a.writeNationalId)),
    )
    const total = toImport.length
    stopRef.current = false
    setResults(new Map())
    setProgress({ done: 0, total })
    setStage('importing')
    const res = new Map<string, Result>()
    let done = 0
    const worker = async () => {
      for (;;) {
        if (stopRef.current) return
        const list = queue.shift()
        if (!list) return
        let failed: string | null = null
        for (const it of list) {
          if (failed) {
            res.set(it.key, { ok: false, message: `ไม่ทำต่อ — งานก่อนหน้าของคนนี้ล้ม: ${failed}` })
          } else {
            try {
              await importOne(it, replace)
              res.set(it.key, { ok: true, message: '' })
            } catch (e) {
              const msg = translate(e instanceof Error ? e.message : String(e))
              res.set(it.key, { ok: false, message: msg })
              failed = msg
            }
          }
          done++
          setProgress({ done, total })
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    setResults(res)
    void qc.invalidateQueries({ queryKey: ['driver'] })
    void qc.invalidateQueries({ queryKey: ['driver-document-url'] })
    setStage('done')
  }

  function downloadReport() {
    const blob = new Blob([reportCsv(plan, results)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `รายงานนำเข้าบัตร_${businessLine === 'B2B' ? 'TRANSPORT' : businessLine}_${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const list = plan.filter((it) => it.status === tab)
  const okCount = [...results.values()].filter((r) => r.ok).length
  const failCount = results.size - okCount

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <Link to="/upload" className="muted" style={{ fontSize: 13, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <IconArrowLeft size={14} /> อัปโหลดไฟล์
          </Link>
          <h1>นำเข้ารูปบัตรประชาชน</h1>
          <p>
            เลือกโฟลเดอร์ <b>พร้อมใช้งาน</b> (มีไฟล์ ข้อมูลพร้อมใช้.csv และโฟลเดอร์ รูป) ระบบจับคู่ชื่อกับ พขร.
            ที่มีอยู่แล้ว แสดงให้ตรวจก่อน แล้วจึงอัปรูปบัตรและบันทึกเลขบัตร — ไม่สร้าง พขร. ใหม่ ไม่ทับรูปเดิมถ้าไม่สั่ง
          </p>
          {businessLine && (
            <p style={{ marginTop: 6 }}>
              จับคู่และนำเข้าเฉพาะ พขร. ฝั่ง <LineBadge line={businessLine} /> — คนขับอีกฝั่งให้สลับฝั่งแล้วเลือกโฟลเดอร์เดิมอีกรอบ
            </p>
          )}
        </div>
      </div>

      {!authLoading && !allowed && (
        <div className="note-box err" style={{ marginBottom: 18 }}>
          {IS_DEMO
            ? 'โหมดทดลองไม่มีที่เก็บรูปจริง จึงนำเข้าไม่ได้'
            : 'นำเข้ารูปบัตรได้เฉพาะบัญชีสิทธิ์ hr หรือ admin'}
        </div>
      )}
      {error && (
        <div className="note-box err" style={{ marginBottom: 18 }}>
          {error}
        </div>
      )}

      {(stage === 'idle' || stage === 'loading') && (
        <div
          className={`dropzone${!allowed ? ' disabled' : ''}`}
          role="button"
          tabIndex={allowed ? 0 : -1}
          aria-disabled={!allowed || stage === 'loading'}
          onClick={() => allowed && stage === 'idle' && inputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && allowed && stage === 'idle') {
              e.preventDefault()
              inputRef.current?.click()
            }
          }}
        >
          <input ref={inputRef} type="file" multiple hidden disabled={!allowed} onChange={(e) => void onPick(e)} />
          {stage === 'loading' ? (
            <>
              <span className="spinner spinner-lg" style={{ marginBottom: 12 }} />
              <b>กำลังอ่านไฟล์และจับคู่กับ พขร. ในระบบ…</b>
            </>
          ) : (
            <>
              <span className="dropzone-icon">
                <IconFile size={22} />
              </span>
              <b>กดเพื่อเลือกโฟลเดอร์ "พร้อมใช้งาน"</b>
              <span className="muted" style={{ fontSize: 13 }}>
                เบราว์เซอร์จะถามยืนยันการอัปโหลดทั้งโฟลเดอร์ — ไฟล์ยังไม่ถูกส่งไปไหนจนกว่าจะกดนำเข้า
              </span>
            </>
          )}
        </div>
      )}

      {stage === 'preview' && (
        <>
          <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-head">
              <h2>ผลการจับคู่</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                {fmtNum(rows.length)} แถวในไฟล์ · รูป {fmtNum(files.size)} ไฟล์ · พขร. ในฝั่งนี้ {fmtNum(db?.drivers.length ?? 0)} คน
              </span>
            </div>
            <div className="stats">
              {TABS.map((s) => (
                <div className="stat" key={s}>
                  <div className="v num">{fmtNum(counts[s])}</div>
                  <div className="l">{STATUS_LABEL[s]}</div>
                </div>
              ))}
            </div>
            <div className="card-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: 13.5 }}>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={opts.replaceImages}
                  onChange={(e) => setOpts({ ...opts, replaceImages: e.target.checked })}
                />
                ทับรูปที่มีอยู่แล้วในระบบ
              </label>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="checkbox"
                  checked={opts.useUnknownDocs}
                  onChange={(e) => setOpts({ ...opts, useUnknownDocs: e.target.checked })}
                />
                ใช้รูปที่ไม่ทราบชนิดเอกสารเป็นรูปบัตรประชาชน
              </label>
            </div>
          </div>

          <div className="card" style={{ marginBottom: 18 }}>
            <div className="card-head" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div role="tablist" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {TABS.map((s) => (
                  <button
                    key={s}
                    role="tab"
                    aria-selected={tab === s}
                    className={`btn btn-sm${tab === s ? ' btn-primary' : ''}`}
                    onClick={() => {
                      setTab(s)
                      setShown(SHOW_STEP)
                    }}
                  >
                    {STATUS_LABEL[s]} ({fmtNum(counts[s])})
                  </button>
                ))}
              </div>
              {tab === 'suggest' && counts.suggest > 0 && (
                <span className="muted" style={{ fontSize: 12.5 }}>
                  ติ๊กทีละคนหลังเปิดดูโปรไฟล์ — รูปบัตรที่แนบผิดคนคือข้อมูลส่วนบุคคลรั่ว
                </span>
              )}
            </div>
            <div className="tablewrap cards cards-list" style={{ border: 0, borderRadius: 0 }}>
              <table>
                <thead>
                  <tr>
                    {tab === 'suggest' && <th style={{ width: 40 }}>ใช่</th>}
                    <th>แถว</th>
                    <th>ชื่อในไฟล์</th>
                    <th>พขร. ในระบบ</th>
                    <th>จับคู่ด้วย</th>
                    <th>จะทำ</th>
                    <th>หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, shown).map((it) => (
                    <tr key={it.key}>
                      {tab === 'suggest' && (
                        <td className="card-check">
                          <input
                            type="checkbox"
                            aria-label={`ยืนยันว่า ${it.row.name} คือ ${it.driver?.full_name}`}
                            checked={confirmed.has(it.key)}
                            onChange={() => {
                              const next = new Set(confirmed)
                              if (next.has(it.key)) next.delete(it.key)
                              else next.add(it.key)
                              setConfirmed(next)
                            }}
                          />
                        </td>
                      )}
                      <td className="mono muted card-corner card-rank">{it.row.sheetRow}</td>
                      <td className="card-title">{it.row.name}</td>
                      <td className="card-second" data-label="พขร. ในระบบ">
                        {it.driver ? (
                          <Link to={`/drivers/${it.driver.id}`} target="_blank" rel="noreferrer">
                            {it.driver.full_name}
                          </Link>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="muted" data-label="จับคู่ด้วย">
                        {it.via ? VIA_LABEL[it.via] : '—'}
                      </td>
                      <td data-label="จะทำ">
                        {[
                          it.file && (it.slot === 'id_card' ? 'รูปบัตร' : 'รูปใบขับขี่'),
                          it.writeNationalId && 'เลขบัตร',
                        ]
                          .filter(Boolean)
                          .join(' + ') || <span className="muted">—</span>}
                      </td>
                      <td className="muted card-wide" style={{ fontSize: 12.5 }}>
                        {it.reason}
                      </td>
                    </tr>
                  ))}
                  {!list.length && (
                    <tr>
                      <td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                        ไม่มีรายการ
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {list.length > shown && (
              <div className="card-pad" style={{ textAlign: 'center' }}>
                <button className="btn btn-sm" onClick={() => setShown(shown + SHOW_STEP)}>
                  แสดงเพิ่ม (เหลือ {fmtNum(list.length - shown)})
                </button>
              </div>
            )}
          </div>

          <div className="card card-pad action-bar" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 220, fontSize: 14 }}>
              จะนำเข้า <b>{fmtNum(toImport.length)}</b> คน — อัปรูป {fmtNum(imageCount)} รูป · บันทึกเลขบัตร{' '}
              {fmtNum(idCount)} คน
              {counts.suggest > 0 && (
                <span className="muted"> (ชื่อใกล้เคียงที่ยืนยันแล้ว {fmtNum(toImport.length - counts.ready)} คน)</span>
              )}
            </div>
            <button className="btn" onClick={downloadReport}>
              <IconDownload size={15} /> ดาวน์โหลดรายงาน
            </button>
            <button className="btn" onClick={() => setStage('idle')}>
              เลือกโฟลเดอร์ใหม่
            </button>
            <button className="btn btn-primary" disabled={!allowed || !toImport.length} onClick={() => void runImport()}>
              นำเข้า {fmtNum(toImport.length)} คน
            </button>
          </div>
        </>
      )}

      {stage === 'importing' && (
        <div className="card card-pad">
          <h2 style={{ marginBottom: 12 }}>กำลังนำเข้า…</h2>
          <div className="progress" style={{ marginBottom: 8 }}>
            <i style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>
            {fmtNum(progress.done)} / {fmtNum(progress.total)} คน
          </p>
          <p className="hint">อย่าปิดหน้านี้หรือสลับไปแอปอื่นจนกว่าจะเสร็จ — หยุดกลางทางแล้วกลับมานำเข้าใหม่ได้ รายการที่เสร็จแล้วจะถูกข้ามเอง</p>
          <button className="btn btn-sm" onClick={() => (stopRef.current = true)}>
            หยุด
          </button>
        </div>
      )}

      {stage === 'done' && (
        <div className="card">
          <div className="card-head">
            <h2>{progress.done < progress.total ? 'หยุดการนำเข้าแล้ว' : 'นำเข้าเสร็จแล้ว'}</h2>
            <span style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={downloadReport}>
                <IconDownload size={14} /> ดาวน์โหลดรายงาน
              </button>
              <button className="btn btn-sm" onClick={() => setStage('idle')}>
                นำเข้าอีกรอบ
              </button>
            </span>
          </div>
          <div className="stats">
            <div className="stat">
              <div className="v num" style={{ color: 'var(--accent)' }}>
                {fmtNum(okCount)}
              </div>
              <div className="l">สำเร็จ</div>
            </div>
            <div className="stat">
              <div className="v num">{fmtNum(failCount)}</div>
              <div className="l">ไม่สำเร็จ</div>
            </div>
            <div className="stat">
              <div className="v num">{fmtNum(progress.total - progress.done)}</div>
              <div className="l">ยังไม่ได้ทำ (หยุดก่อน)</div>
            </div>
          </div>
          {failCount > 0 && (
            <div className="card-pad">
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
                {plan
                  .filter((it) => results.get(it.key)?.ok === false)
                  .slice(0, 50)
                  .map((it) => (
                    <li key={it.key}>
                      {it.row.name} — {results.get(it.key)!.message}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          <p className="hint card-pad" style={{ marginTop: 0 }}>
            รายงานมีชื่อและเลขบัตรประชาชน — เก็บไว้ในเครื่องเท่านั้น ห้ามแชร์หรืออัปขึ้นที่สาธารณะ
          </p>
        </div>
      )}
    </main>
  )
}
