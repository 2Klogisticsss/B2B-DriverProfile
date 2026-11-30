/**
 * นำเข้ารูปบัตรประชาชน/ใบขับขี่ทีละมาก ๆ จากโฟลเดอร์ "พร้อมใช้งาน" (ผลจากชุดสคริปต์ใน ID-CARD/)
 *
 * โฟลเดอร์มี ข้อมูลพร้อมใช้.csv (หนึ่งแถวต่อหนึ่งรูป) + รูป/*.webp — ไฟล์นี้คือส่วนตรรกะล้วน:
 * อ่าน CSV, จับคู่ชื่อกับ พขร. ในฝั่งที่ล็อกอินอยู่, ตัดสินว่าแต่ละแถวต้องทำอะไร และแปลงรูปเป็น JPEG
 * (bucket driver-documents รับเฉพาะ image/jpeg ≤ 5 MB — 0045) หน้าจอ IdCardImport.tsx เป็นคนสั่งเขียนจริง
 *
 * กติกาที่ตกลงไว้: เอาเฉพาะ "บุคคล" · ไม่สร้าง พขร. ใหม่ (หาไม่เจอ = ข้ามและลงรายงาน) · ไม่ทับรูป/เลขบัตร
 * ที่มีอยู่แล้วโดยไม่ตั้งใจ · บันทึกเลขบัตรลง driver_private.national_id เมื่อผ่าน checksum
 */
import { bareName, isSamePerson, similarity } from './normalize'

/**
 * เปิด/ปิดหน้านำเข้ารูปบัตร — ปิดไว้หลังนำเข้าชุดแรกเสร็จ (ซ่อนการ์ดในหน้าอัปโหลดและเด้ง /upload/id-cards
 * กลับ /upload) เปลี่ยนเป็น true แล้ว build + deploy เมื่อจะใช้อีกครั้ง โค้ดทั้งหมดยังอยู่ครบ
 */
export const ID_CARD_IMPORT_ENABLED = false

export const DOC_BUCKET = 'driver-documents'
const MAX_EDGE = 1600
const MAX_BYTES = 5 * 1024 * 1024

// ---------------------------------------------------------------- CSV

/** CSV ตาม RFC 4180 (ช่องที่มีจุลภาค/ขึ้นบรรทัดใหม่อยู่ในเครื่องหมายคำพูด) — ไฟล์มาจาก Python csv */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (quoted) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ''))
}

const COL = {
  sheetRow: 'แถวในชีต',
  nationalId: 'เลขบัตรประชาชน/เลขนิติบุคคล',
  kind: 'ประเภท',
  first: 'ชื่อ',
  last: 'นามสกุล',
  docs: 'เอกสารในรูป',
  file: 'ไฟล์รูป',
  status: 'สถานะ',
} as const

export interface CardRow {
  sheetRow: string
  nationalId: string
  kind: string
  name: string
  docs: string
  /** ชื่อไฟล์อย่างเดียว (ตัด "รูป/" ออก) normalize เป็น NFC แล้ว */
  fileName: string
  status: string
}

export class CardCsvError extends Error {}

export function readCardCsv(text: string): CardRow[] {
  const rows = parseCsv(text)
  const head = rows[0]?.map((h) => h.trim()) ?? []
  const idx = Object.fromEntries(
    Object.entries(COL).map(([k, label]) => [k, head.indexOf(label)]),
  ) as Record<keyof typeof COL, number>
  const missing = Object.entries(idx)
    .filter(([, i]) => i < 0)
    .map(([k]) => COL[k as keyof typeof COL])
  if (missing.length) {
    throw new CardCsvError(`ไฟล์ CSV ไม่มีคอลัมน์: ${missing.join(', ')}`)
  }
  const get = (r: string[], k: keyof typeof COL) => (r[idx[k]] ?? '').trim()
  return rows.slice(1).map((r) => ({
    sheetRow: get(r, 'sheetRow'),
    nationalId: get(r, 'nationalId').replace(/\D/g, ''),
    kind: get(r, 'kind'),
    name: `${get(r, 'first')} ${get(r, 'last')}`.replace(/\s+/g, ' ').trim(),
    docs: get(r, 'docs'),
    fileName: baseName(get(r, 'file')),
    status: get(r, 'status'),
  }))
}

export function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? '').normalize('NFC')
}

// ---------------------------------------------------------------- ตัวตน

/** เลขประจำตัวประชาชน 13 หลักพร้อมหลักตรวจสอบ (หลักที่ 13) */
export function thaiIdValid(id: string): boolean {
  if (!/^\d{13}$/.test(id)) return false
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(id[i]) * (13 - i)
  return (11 - (sum % 11)) % 10 === Number(id[12])
}

// คำนำหน้าแบบคำเต็มต้องมีช่องว่างตามหลัง — ไม่งั้นชื่อที่ขึ้นต้นด้วย "นาง"/"นาย" (เช่น นางนวล)
// จะถูกตัดจนไปชนกับชื่อคนอื่น ส่วนแบบย่อมีจุดเป็นตัวกั้นอยู่แล้ว
const TITLE = /^(?:(?:นางสาว|นาง|นาย|mrs|mr|ms|miss)\s+|(?:น\.ส\.|นส\.|ด\.ช\.|ด\.ญ\.|mrs\.|mr\.|ms\.)\s*)/i

/** กุญแจเทียบชื่อ: ตัดคำนำหน้า วงเล็บ ช่องว่าง จุด — "นาย สมชาย  ใจดี (ท4)" = "สมชายใจดี" */
export function nameKey(name: string): string {
  return name
    .normalize('NFC')
    .replace(/\(.*?\)/g, ' ')
    .trim()
    .replace(TITLE, '')
    .replace(/[\s.]+/g, '')
    .toLowerCase()
}

function nameTokens(name: string): string[] {
  return name
    .normalize('NFC')
    .replace(/\(.*?\)/g, ' ')
    .trim()
    .replace(TITLE, '')
    .split(/\s+/)
    .filter(Boolean)
}

// ---------------------------------------------------------------- แผนการนำเข้า

export interface DbDriver {
  id: string
  full_name: string
}
export interface DbAlias {
  driver_id: string
  alias_name: string
}
export interface DbPrivate {
  driver_id: string
  national_id: string | null
  id_card_path: string | null
  driver_license_path: string | null
}

export type Slot = 'id_card' | 'driver_license'

export type PlanStatus =
  | 'ready' // จะเขียน
  | 'suggest' // ชื่อใกล้เคียง ต้องติ๊กยืนยันก่อน
  | 'nothing' // จับคู่ได้ แต่ข้อมูลในระบบครบแล้ว
  | 'skip' // ไม่นำเข้า (ดู reason)

export interface PlanItem {
  key: string
  row: CardRow
  status: PlanStatus
  reason: string
  driver: DbDriver | null
  /** วิธีที่จับคู่ได้ — ใช้โชว์ในตาราง */
  via: 'national_id' | 'name' | 'alias' | 'similar' | null
  /** ไฟล์รูปที่จะอัป (null = ไม่อัปรูป เช่น มีรูปอยู่แล้วหรือไม่มีไฟล์) */
  file: File | null
  slot: Slot | null
  /** เลขบัตรที่จะเขียน (null = ไม่เขียน) */
  writeNationalId: string | null
  /** เลขบัตรที่ พขร. คนนี้ต้องมี (หรือยังว่าง) ตอนเขียนจริง — null = ในระบบต้องยังว่างเหมือนตอนตรวจ */
  expectNid: string | null
}

export interface PlanOptions {
  /** ทับรูปที่มีอยู่แล้วในระบบ */
  replaceImages: boolean
  /** รูปที่สคริปต์ระบุชนิดเอกสารไม่ได้ ("ไม่ทราบ") ให้ถือเป็นรูปบัตรประชาชน */
  useUnknownDocs: boolean
}

export function objectPath(driverId: string, slot: Slot): string {
  return `${driverId}/${slot === 'id_card' ? 'id_card' : 'license'}.jpg`
}

function slotFor(docs: string, opts: PlanOptions): Slot | null {
  if (docs.includes('บัตรประชาชน')) return 'id_card'
  if (docs === 'ใบขับขี่') return 'driver_license'
  if (docs === 'ไม่ทราบ' && opts.useUnknownDocs) return 'id_card'
  return null
}

/** ลำดับความน่าเชื่อของแถวเมื่อหลายแถวแย่งช่องเดียวกันของ พขร. คนเดียวกัน (มากกว่า = ดีกว่า) */
function rowScore(it: PlanItem): number {
  let s = 0
  if (it.row.docs === 'บัตรประชาชน' || it.row.docs === 'ใบขับขี่') s += 2 // รูปมีเอกสารเดียว ชัดกว่ารูปรวม
  if (it.row.status === 'ตรงกับชีต') s += 1
  return s
}

const cleanNid = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '') || null

export function buildPlan(
  rows: CardRow[],
  files: Map<string, File>,
  drivers: DbDriver[],
  aliases: DbAlias[],
  privates: DbPrivate[],
  opts: PlanOptions,
): PlanItem[] {
  const byId = new Map(drivers.map((d) => [d.id, d]))
  const priv = new Map(privates.map((p) => [p.driver_id, p]))

  const byKey = new Map<string, Set<string>>()
  const addKey = (k: string, id: string) => {
    if (!k) return
    const s = byKey.get(k) ?? new Set<string>()
    s.add(id)
    byKey.set(k, s)
  }
  for (const d of drivers) addKey(nameKey(d.full_name), d.id)
  const aliasKey = new Map<string, Set<string>>()
  for (const a of aliases) {
    if (!byId.has(a.driver_id)) continue
    const k = nameKey(a.alias_name)
    const s = aliasKey.get(k) ?? new Set<string>()
    s.add(a.driver_id)
    aliasKey.set(k, s)
  }
  const byNationalId = new Map<string, string[]>()
  for (const p of privates) {
    if (!p.national_id || !byId.has(p.driver_id)) continue
    const id = p.national_id.replace(/\D/g, '')
    byNationalId.set(id, [...(byNationalId.get(id) ?? []), p.driver_id])
  }
  // ดัชนีคำ (ชื่อต้น/นามสกุล) ไว้หาชื่อใกล้เคียงโดยไม่ต้องเทียบกับ พขร. ทุกคน
  const byToken = new Map<string, DbDriver[]>()
  for (const d of drivers) {
    for (const t of nameTokens(d.full_name)) {
      const list = byToken.get(t) ?? []
      list.push(d)
      byToken.set(t, list)
    }
  }

  const items: PlanItem[] = rows.map((row, i) => {
    const base: PlanItem = {
      key: `${i}:${row.sheetRow}`,
      row,
      status: 'skip',
      reason: '',
      driver: null,
      via: null,
      file: files.get(row.fileName) ?? null,
      slot: null,
      writeNationalId: null,
      expectNid: null,
    }
    if (row.kind !== 'บุคคล' || row.status === 'เลขนิติบุคคล') {
      return { ...base, reason: 'นิติบุคคล/เอกสารบริษัท — ไม่นำเข้า' }
    }
    if (!row.name) return { ...base, reason: 'ไม่มีชื่อในแถว' }

    // 1) เลขบัตรที่บันทึกไว้แล้วในระบบ — แม่นที่สุด
    const nid = byNationalId.get(row.nationalId)
    if (nid?.length === 1) return { ...base, driver: byId.get(nid[0]!)!, via: 'national_id' }
    if (nid && nid.length > 1) {
      return { ...base, reason: `เลขบัตรนี้อยู่กับ พขร. ${nid.length} คนในระบบ — ต้องแก้ด้วยมือ` }
    }

    // 2) ชื่อตรงกันทุกตัวอักษร (หลังตัดคำนำหน้า/ช่องว่าง) แล้วค่อยชื่อสะกดอื่นที่เคยเห็น
    const k = nameKey(row.name)
    for (const [via, index] of [
      ['name', byKey],
      ['alias', aliasKey],
    ] as const) {
      const hit = index.get(k)
      if (!hit) continue
      if (hit.size === 1) return { ...base, driver: byId.get([...hit][0]!)!, via }
      return { ...base, reason: `ชื่อนี้ตรงกับ พขร. ${hit.size} คนในฝั่งนี้ — แยกไม่ได้ว่าคนไหน` }
    }

    // 3) ชื่อใกล้เคียง — เสนอให้ติ๊กยืนยันเอง ไม่จับคู่ให้อัตโนมัติ
    const seen = new Set<string>()
    let best: { d: DbDriver; score: number } | null = null
    let ties = 0
    for (const t of nameTokens(row.name)) {
      for (const d of byToken.get(t) ?? []) {
        if (seen.has(d.id)) continue
        seen.add(d.id)
        if (!isSamePerson(d.full_name, row.name)) continue
        const score = similarityScore(d.full_name, row.name)
        if (!best || score > best.score) {
          best = { d, score }
          ties = 0
        } else if (score === best.score) ties++
      }
    }
    if (best && ties === 0) {
      return { ...base, status: 'suggest', driver: best.d, via: 'similar', reason: 'ชื่อใกล้เคียง — ติ๊กยืนยันถ้าเป็นคนเดียวกัน' }
    }
    if (best) return { ...base, reason: 'ชื่อใกล้เคียง พขร. หลายคน — แยกไม่ได้ว่าคนไหน' }
    return { ...base, reason: 'ไม่พบ พขร. ชื่อนี้ในฝั่งนี้' }
  })

  const skip = (it: PlanItem, reason: string): PlanItem => ({
    ...it,
    status: 'skip',
    reason,
    file: null,
    slot: null,
    writeNationalId: null,
  })

  // ก) แถวที่เลขบัตรขัดกับเลขที่บันทึกไว้ในระบบ — ตัดออกก่อนจัดอันดับ แถวอื่นของคนเดียวกันที่เลขตรงยังมีสิทธิ์
  const stage = items.map((it): PlanItem => {
    if (!it.driver) return { ...it, file: null }
    const dbNid = cleanNid(priv.get(it.driver.id)?.national_id)
    if (dbNid && dbNid !== it.row.nationalId) {
      return skip(it, 'เลขบัตรในไฟล์ไม่ตรงกับที่บันทึกไว้ในระบบ — อาจเป็นคนละคน')
    }
    // ตอนจับคู่ทุกแถวเริ่มจาก status 'skip' — แถวที่จับคู่ได้ต้องยกสถานะขึ้นก่อนเข้ากลุ่ม
    return { ...it, status: it.via === 'similar' ? 'suggest' : 'ready' }
  })

  // ข) จัดกลุ่มตาม พขร. แล้วเลือกแถวที่ดีที่สุด "ต่อช่องเอกสาร" (รูปบัตรกับรูปใบขับขี่เข้าได้ทั้งคู่)
  const groups = new Map<string, number[]>()
  stage.forEach((it, i) => {
    if (!it.driver || it.status === 'skip') return
    groups.set(it.driver.id, [...(groups.get(it.driver.id) ?? []), i])
  })

  const out = [...stage]
  for (const [driverId, idxs] of groups) {
    const p = priv.get(driverId)
    const dbNid = cleanNid(p?.national_id)
    // จับคู่ได้แน่นอนอย่างน้อยหนึ่งแถว = ทิ้งแถวที่มาจากชื่อใกล้เคียง (อาจเป็นคนอื่นที่ชื่อคล้าย)
    const sure = idxs.filter((i) => stage[i]!.via !== 'similar')
    const live = sure.length ? sure : idxs
    for (const i of idxs) {
      if (!live.includes(i)) {
        out[i] = skip(stage[i]!, `ซ้ำ — แถวในชีต ${stage[live[0]!]!.row.sheetRow} จับคู่ พขร. คนนี้ได้แน่นอนกว่า`)
      }
    }

    const notes = new Map<number, string[]>(live.map((i) => [i, []]))
    const lostTo = new Map<number, string>()
    const fileFor = new Map<number, { file: File; slot: Slot }>()

    for (const slot of ['id_card', 'driver_license'] as const) {
      const cands = live.filter((i) => slotFor(stage[i]!.row.docs, opts) === slot && files.has(stage[i]!.row.fileName))
      if (!cands.length) continue
      const win = cands.reduce((a, b) => (rowScore(stage[b]!) > rowScore(stage[a]!) ? b : a))
      for (const i of cands) if (i !== win) lostTo.set(i, stage[win]!.row.sheetRow)
      const existing = slot === 'id_card' ? p?.id_card_path : p?.driver_license_path
      if (existing && !opts.replaceImages) notes.get(win)!.push('มีรูปในระบบอยู่แล้ว ไม่ทับ')
      else fileFor.set(win, { file: files.get(stage[win]!.row.fileName)!, slot })
    }
    for (const i of live) {
      const r = stage[i]!.row
      const slot = slotFor(r.docs, opts)
      if (!slot) notes.get(i)!.push(r.docs === 'ไม่ทราบ' ? 'ไม่ทราบว่ารูปเป็นเอกสารอะไร ไม่อัปรูป' : 'ไม่ใช่รูปบัตร ไม่อัปรูป')
      else if (!files.has(r.fileName)) notes.get(i)!.push('ไม่มีไฟล์รูปในโฟลเดอร์')
    }

    // เลขบัตร: บันทึกเมื่อในระบบยังว่าง และทุกแถวของคนนี้ที่เลขถูกต้องให้เลขเดียวกัน
    let nidCarrier: number | null = null
    let writeNid: string | null = null
    if (!dbNid) {
      const valid = new Set(live.map((i) => stage[i]!.row.nationalId).filter(thaiIdValid))
      if (valid.size === 1) {
        writeNid = [...valid][0]!
        const withNid = live.filter((i) => stage[i]!.row.nationalId === writeNid)
        nidCarrier =
          withNid.find((i) => fileFor.get(i)?.slot === 'id_card') ??
          withNid.find((i) => fileFor.has(i)) ??
          withNid.reduce((a, b) => (rowScore(stage[b]!) > rowScore(stage[a]!) ? b : a))
      } else if (valid.size > 1) {
        // ไม่รู้ว่าเลขไหนถูก = ไม่รู้ว่ารูปไหนเป็นของคนนี้จริง — ไม่นำเข้าอะไรของคนนี้เลย
        for (const i of live) out[i] = skip(stage[i]!, 'แถวของคนนี้ให้เลขบัตรไม่ตรงกัน — ต้องตรวจด้วยมือ')
        continue
      }
      for (const i of live) {
        if (!thaiIdValid(stage[i]!.row.nationalId)) notes.get(i)!.push('เลขบัตรไม่ผ่านการตรวจหลักสุดท้าย')
      }
    }

    for (const i of live) {
      const it = stage[i]!
      const f = fileFor.get(i)
      const nid = i === nidCarrier ? writeNid : null
      if (f || nid) {
        const reason = [it.status === 'suggest' ? it.reason : '', ...notes.get(i)!].filter(Boolean).join(' · ')
        out[i] = {
          ...it,
          status: it.status === 'suggest' ? 'suggest' : 'ready',
          reason,
          file: f?.file ?? null,
          slot: f?.slot ?? null,
          writeNationalId: nid,
          expectNid: dbNid ?? writeNid,
        }
      } else if (lostTo.has(i)) {
        out[i] = skip(it, `ซ้ำ — ใช้รูปจากแถวในชีต ${lostTo.get(i)} แทน`)
      } else {
        const own = notes.get(i)!
        out[i] = {
          ...skip(it, own.join(' · ') || 'ข้อมูลในระบบครบแล้ว'),
          status: own.some((n) => n.startsWith('มีรูปในระบบ')) || !own.length ? 'nothing' : 'skip',
        }
      }
    }
  }

  // ค) เลขบัตรเดียวกัน (ที่ถูกต้อง) ชี้ไปที่ พขร. หลายคน — บอกไม่ได้ว่าแถวไหนถูก ไม่นำเข้าทั้งหมด
  const nidOwners = new Map<string, Set<string>>()
  for (const it of out) {
    if (!it.driver || !thaiIdValid(it.row.nationalId)) continue
    if (it.status === 'skip' && !it.reason.startsWith('ซ้ำ')) continue
    const set = nidOwners.get(it.row.nationalId) ?? new Set<string>()
    set.add(it.driver.id)
    nidOwners.set(it.row.nationalId, set)
  }
  for (const p of privates) {
    const nid = cleanNid(p.national_id)
    if (nid && byId.has(p.driver_id)) nidOwners.get(nid)?.add(p.driver_id)
  }
  const blocked = new Set<string>()
  for (const owners of nidOwners.values()) if (owners.size > 1) owners.forEach((d) => blocked.add(d))
  return out.map((it) => {
    if (!it.driver || !blocked.has(it.driver.id) || (it.status !== 'ready' && it.status !== 'suggest')) return it
    return skip(it, 'เลขบัตรเดียวกันชี้ไปที่ พขร. หลายคน — ต้องตรวจด้วยมือว่าแถวไหนถูก')
  })
}

/** ค่าเดียวกับที่ isSamePerson ใช้ตัดสิน — ใช้เลือกคนที่ใกล้ที่สุดเมื่อผ่านเกณฑ์หลายคน */
function similarityScore(a: string, b: string): number {
  return similarity(bareName(a), bareName(b))
}

// ---------------------------------------------------------------- รูป

export class CardImageError extends Error {}

/** WebP/PNG/JPEG → JPEG ด้านยาวไม่เกิน 1600px ไม่ครอป (รูปผ่านการครอปจากสคริปต์มาแล้ว) */
export async function toJpeg(file: File): Promise<Blob> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new CardImageError('เปิดไฟล์รูปไม่ได้')
  }
  try {
    for (const quality of [0.85, 0.7, 0.55]) {
      const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
      const w = Math.max(1, Math.round(bmp.width * scale))
      const h = Math.max(1, Math.round(bmp.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new CardImageError('เบราว์เซอร์ไม่รองรับการแปลงรูป')
      // JPEG ไม่มีความโปร่งใส — รองพื้นขาวไว้ ไม่งั้นส่วนโปร่งใสกลายเป็นสีดำ
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(bmp, 0, 0, w, h)
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality))
      if (!blob) throw new CardImageError('แปลงรูปเป็น JPEG ไม่สำเร็จ')
      if (blob.size <= MAX_BYTES) return blob
    }
    throw new CardImageError('รูปใหญ่เกิน 5 MB แม้ลดคุณภาพแล้ว')
  } finally {
    bmp.close()
  }
}

// ---------------------------------------------------------------- รายงาน

export const STATUS_LABEL: Record<PlanStatus, string> = {
  ready: 'พร้อมนำเข้า',
  suggest: 'ชื่อใกล้เคียง',
  nothing: 'ครบอยู่แล้ว',
  skip: 'ไม่นำเข้า',
}

/** CSV รายงานผล (มีชื่อและเลขบัตร — เป็นข้อมูลส่วนบุคคล เก็บในเครื่องเท่านั้น) */
export function reportCsv(
  items: PlanItem[],
  result: Map<string, { ok: boolean; message: string }>,
): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const head = ['แถวในชีต', 'ชื่อในไฟล์', 'เลขบัตร', 'สถานะ', 'พขร. ในระบบ', 'จับคู่ด้วย', 'เหตุผล', 'ผลการนำเข้า']
  const via: Record<string, string> = { national_id: 'เลขบัตร', name: 'ชื่อ', alias: 'ชื่อสะกดอื่น', similar: 'ชื่อใกล้เคียง' }
  const lines = items.map((it) => {
    const r = result.get(it.key)
    return [
      it.row.sheetRow,
      it.row.name,
      it.row.nationalId,
      STATUS_LABEL[it.status],
      it.driver?.full_name ?? '',
      it.via ? via[it.via]! : '',
      it.reason,
      r ? (r.ok ? 'สำเร็จ' : `ไม่สำเร็จ: ${r.message}`) : '',
    ]
      .map(esc)
      .join(',')
  })
  return '﻿' + [head.join(','), ...lines].join('\r\n')
}
