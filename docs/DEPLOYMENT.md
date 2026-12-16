# คู่มือ Deploy และการดูแลระบบ — ระบบโปรไฟล์ พขร. (2Klogistics)

เอกสารนี้คือ "กฎ" และ "แผนที่" ของระบบ: ทุกอย่างอยู่ที่ไหน ใครแก้อะไรได้ และขั้นตอน deploy
ที่ใช้จริงบน production ทุกครั้ง อ่านให้จบก่อนแก้ฐานข้อมูลหรือ deploy ครั้งแรก

> repo นี้เป็น **Public** — ห้ามใส่ key, รหัสผ่าน, project ref, อีเมลพนักงาน หรือข้อมูล พขร. จริง
> ลงในเอกสาร/โค้ด/commit message เด็ดขาด ค่าจริงทั้งหมดดูได้จาก Dashboard ของแต่ละบริการ

ปรับปรุงล่าสุด: 2026-11-25 (หลัง migration 0046)

---

## สารบัญ

1. [ภาพรวม: อะไรอยู่ที่ไหน](#1-ภาพรวม-อะไรอยู่ที่ไหน)
2. [กฎเหล็ก (ห้ามละเมิด)](#2-กฎเหล็ก-ห้ามละเมิด)
3. [ฐานข้อมูล Supabase](#3-ฐานข้อมูล-supabase)
4. [การแก้ฐานข้อมูล (migration)](#4-การแก้ฐานข้อมูล-migration)
5. [การ deploy หน้าเว็บ](#5-การ-deploy-หน้าเว็บ)
6. [การแยกฝั่ง TRANSPORT / EXPRESS](#6-การแยกฝั่ง-transport--express)
7. [บัญชีผู้ใช้และสิทธิ์](#7-บัญชีผู้ใช้และสิทธิ์)
8. [ข้อมูลส่วนบุคคลและไฟล์ที่ห้ามหลุด](#8-ข้อมูลส่วนบุคคลและไฟล์ที่ห้ามหลุด)
9. [การทดสอบก่อน deploy](#9-การทดสอบก่อน-deploy)
10. [ความจุ ประสิทธิภาพ และการสำรองข้อมูล](#10-ความจุ-ประสิทธิภาพ-และการสำรองข้อมูล)
11. [แก้ปัญหาที่เคยเจอ](#11-แก้ปัญหาที่เคยเจอ)
12. [ประวัติ migration ที่สำคัญ](#12-ประวัติ-migration-ที่สำคัญ)
13. [Checklist](#13-checklist)

---

## 1. ภาพรวม: อะไรอยู่ที่ไหน

| ส่วน | อยู่ที่ไหน | หมายเหตุ |
|---|---|---|
| **โค้ด (repo หลัก)** | GitHub `2Klogisticsss/B2B-DriverProfile` branch `main` | ใช้ที่นี่ที่เดียว (remote `origin`) — repo เก่าใต้บัญชีส่วนตัวเลิกใช้แล้ว |
| **หน้าเว็บ (production)** | Cloudflare Pages โปรเจกต์ `2klogistics-b2b-driverprofile` | URL: <https://2klogistics-b2b-driverprofile.pages.dev> — static SPA ไม่มี server ของเราเอง |
| **ฐานข้อมูล + Auth + Storage** | Supabase โปรเจกต์ **B2B-DriverProfile** (องค์กร 2Klogistic, แผน **Free**, branch `main` = PRODUCTION) | Postgres 15+, RLS, Auth (อีเมล+รหัสผ่าน), Storage |
| **รูปเอกสาร พขร.** | Supabase Storage bucket `driver-documents` (private) | `{driver_id}/id_card.jpg`, `{driver_id}/license.jpg` · JPEG เท่านั้น ≤ 5 MB (0045) |
| **migration (โครงสร้าง DB)** | `supabase/migrations/NNNN_*.sql` | รันด้วยมือใน SQL Editor ตามลำดับเลข (ดูหัวข้อ 4) |
| **สคริปต์ทดสอบบน production** | `supabase/tests/*.sql` | ทดสอบแบบยกเลิกตัวเอง ไม่ทิ้งข้อมูล |
| **ค่าเชื่อมต่อของหน้าเว็บ** | `apps/web/.env.local` (ไม่ commit) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` — ดูหัวข้อ 5.1 |
| **ตั้งค่า header / SPA routing** | `apps/web/public/_headers`, `apps/web/public/_redirects` | คัดลอกเข้า `dist/` ตอน build |
| **ข้อมูลโหมดทดลอง** | `demo-data/` ที่รากของ repo (ไม่ commit, ไม่ deploy) | มีชื่อ+เบอร์ พขร. จริง — ดูหัวข้อ 8 |
| **ETL ชุดแรก** | `scripts/etl_excel.py`, `supabase/load_from_csv.sql` | ใช้ตอนตั้งระบบครั้งแรกเท่านั้น ปัจจุบันนำเข้าผ่านหน้า "อัปโหลดไฟล์" |
| **หลักการให้คะแนน** | `หลักการให้คะแนนและจัดอันดับ.md` | |

### สถาปัตยกรรมโดยย่อ

```
เบราว์เซอร์ผู้ใช้
   │  โหลดหน้าเว็บ (HTML/JS/CSS)
   ▼
Cloudflare Pages ──(ไฟล์ static เท่านั้น ไม่มีตรรกะฝั่งเซิร์ฟเวอร์)
   │
   │  เรียกข้อมูลตรงจากเบราว์เซอร์ด้วย anon key + JWT ของผู้ใช้
   ▼
Supabase
   ├─ Auth          ยืนยันตัวตน ออก JWT
   ├─ Postgres      ตาราง + RLS (สิทธิ์ทั้งหมดบังคับที่นี่) + trigger + ฟังก์ชัน
   └─ Storage       รูปเอกสาร (private, RLS)
```

**สิทธิ์ทุกอย่างบังคับที่ฐานข้อมูล (RLS)** หน้าเว็บแค่ซ่อนเมนู — ถ้าหน้าเว็บมีบั๊ก ข้อมูลก็ยังไม่รั่ว
เพราะฉะนั้นการแก้สิทธิ์ต้องแก้ใน migration เสมอ ไม่ใช่แก้แค่หน้าเว็บ

---

## 2. กฎเหล็ก (ห้ามละเมิด)

### 2.1 ฐานข้อมูล

1. **ห้ามใช้ Supabase CLI กับ production และห้ามต่อฐานข้อมูลตรง** (`supabase db push`, `psql`, connection string)
   ทุกการเปลี่ยนแปลงเป็นไฟล์ `.sql` ใน `supabase/migrations/` แล้ว **คนรันด้วยมือใน SQL Editor**
2. **ห้ามให้/รับ/เก็บ token, service_role key หรือรหัสผ่านฐานข้อมูล** ในแชต, โค้ด, ไฟล์ env ของหน้าเว็บ หรือเครื่องมือ AI
3. **ไฟล์ migration ที่รันบน production แล้ว ห้ามแก้เนื้อหา** — จะแก้อะไรให้เขียนไฟล์เลขใหม่ต่อท้าย
4. migration ที่เปลี่ยนหลายอย่างต้องห่อด้วย `begin; … commit;` — ล้มกลางทางแล้วต้องไม่ค้างครึ่ง ๆ กลาง ๆ
5. ทุก migration ต้องมี **ผลตรวจท้ายไฟล์** (query ที่คืนค่าให้ดู เช่นต้องเป็น 0 ทั้งหมด) และบอกวิธีย้อนกลับในคอมเมนต์หัวไฟล์
6. ค่าฝั่งในฐานข้อมูลคือ `'B2B'` และ `'EXPRESS'` — **ห้ามเปลี่ยน `'B2B'` เป็น `'TRANSPORT'` ในฐานข้อมูล**
   (hash กันซ้ำ, uuid, RLS ผูกกับค่านี้) TRANSPORT เป็นแค่ชื่อที่แสดงบนหน้าเว็บ (`apps/web/src/lib/lines.ts`)
7. ห้ามแตะข้อมูลฝั่ง TRANSPORT (B2B) เมื่อทำงานให้ฝั่ง EXPRESS และกลับกัน — ทุกการเปลี่ยนต้องพิสูจน์ได้ว่าตัวเลขอีกฝั่งไม่ขยับ

### 2.2 Git และการ deploy

1. **commit / push / deploy ต้องมีคนสั่งชัดเจนทุกครั้ง** — อนุมัติครั้งก่อนไม่นับเป็นอนุมัติครั้งนี้
2. ห้ามเริ่มการเปลี่ยนแปลงขนาดใหญ่โดยไม่มีคำสั่งเป็นลายลักษณ์อักษร
3. deploy ได้เฉพาะโค้ดที่ **ผ่าน typecheck + build** และ commit แล้วเท่านั้น
4. ถ้า commit ใหม่มีไฟล์ migration → **รัน SQL บน production ก่อน แล้วค่อย deploy หน้าเว็บ**
   (ยกเว้นหน้าเว็บออกแบบให้ทำงานได้แม้ยังไม่รัน — ต้องตรวจโค้ดก่อนทุกครั้ง)
5. หลัง deploy ต้อง **ตรวจว่าไฟล์บน production ตรงกับ `dist/` ทุกไฟล์** (หัวข้อ 5.4) — ไม่ตรวจ = ยังไม่ถือว่า deploy เสร็จ
6. ห้าม `git push --force` บน `main`

### 2.3 ความปลอดภัย

1. ห้าม commit `.env`, `.env.local`, `data/out/`, `demo-data/` (มีใน `.gitignore` แล้ว ห้ามเอาออก)
2. ห้ามวางไฟล์ข้อมูลจริงใน `apps/web/public/` — Vite คัดลอกทุกอย่างในนั้นขึ้น production (เคยหลุดมาแล้ว ดูหัวข้อ 8)
3. `VITE_*` เปิดเผยได้เพราะฝังใน bundle — แต่ **ห้ามใส่ service_role key ใน `VITE_*` เด็ดขาด** (ข้าม RLS ได้ทั้งหมด)

---

## 3. ฐานข้อมูล Supabase

### 3.1 ข้อมูลโปรเจกต์

| รายการ | ค่า |
|---|---|
| ชื่อโปรเจกต์ใน Dashboard | `B2B-DriverProfile` |
| องค์กร | `2Klogistic` |
| แผน | Free (จำกัด 500 MB ฐานข้อมูล, 1 GB storage) |
| URL / anon key | Dashboard → Project Settings → API (อยู่ใน `apps/web/.env.local` ของเครื่องที่ deploy) |
| เข้าถึงแก้ไข | ผ่าน **SQL Editor** ใน Dashboard เท่านั้น |

### 3.2 ตารางหลัก

| ตาราง | เก็บอะไร | ฝั่ง |
|---|---|---|
| `profiles` | บัญชีผู้ใช้ (role, business_line, is_active) ผูกกับ `auth.users` | ต่อบัญชี |
| `drivers` | พขร. หนึ่งแถวต่อคนต่อฝั่ง + ตัวสรุป `job_count`, `job_last_date` | `business_line` |
| `driver_private` | ข้อมูลอ่อนไหว (บัญชีธนาคาร, เลขบัตร, path รูปเอกสาร) — เฉพาะ admin/hr | ผ่าน driver |
| `driver_phones`, `driver_contacts`, `driver_aliases` | เบอร์เพิ่ม, ผู้ติดต่อ, ชื่อสะกดอื่น | ผ่าน driver |
| `driver_status_history` | ประวัติเปลี่ยนสถานะ (active / probation / inactive) | ผ่าน driver |
| `driver_favorites` | พขร. ที่ผู้ใช้ปักหมุด (ส่วนตัวต่อคน) | ต่อบัญชี |
| `jobs` | เที่ยวงาน หนึ่งแถวต่อเที่ยว (`row_hash` กันนำเข้าซ้ำ) | `segment` |
| `job_assignments` | ผูก พขร. กับเที่ยว (+ outcome: completed / no_show / incident …) | ผ่าน job/driver |
| `driver_job_combos` | ตารางสรุป พขร.×ลูกค้า×ประเภทรถ×ทะเบียน×เส้นทาง (trigger ดูแล ห้ามเขียนเอง) | `business_line` |
| `customers`, `vehicle_types`, `vehicles` | ข้อมูลอ้างอิง แยกต่อฝั่ง | `business_line` |
| `import_batches` | ประวัติการอัปโหลดไฟล์ | `business_line` |
| `driver_ratings`, `rating_scores`, `rating_criteria` | ใบประเมิน, คะแนนรายเกณฑ์, หัวข้อประเมิน (ใช้ร่วมสองฝั่ง แก้ได้จาก SQL Editor เท่านั้น) | ผ่าน driver |
| `banks` | รายชื่อธนาคาร (ใช้ร่วม) | — |
| `user_activity_sessions` | เวลาเข้า/ออกระบบ เก็บ 60 วัน | ต่อบัญชี |
| `express_team` | รายชื่ออีเมลทีม EXPRESS — สมัครแล้วเป็นฝั่ง EXPRESS อัตโนมัติ | ตั้งจาก SQL Editor |
| `line_switchers` | อีเมลที่เลือกฝั่งได้ตอนเข้าสู่ระบบ | ตั้งจาก SQL Editor |

### 3.3 view / ฟังก์ชันที่หน้าเว็บใช้

| ชื่อ | ใช้ที่ |
|---|---|
| `driver_directory` | หน้ารายชื่อ พขร. |
| `drivers_pending_review` | หน้ารอประเมิน |
| `search_drivers(...)` | หน้าหา พขร. เข้ารับงาน (จัดอันดับ) |
| `search_routes(...)` | คำแนะนำเส้นทาง |
| `submit_rating(...)` | บันทึกใบประเมิน (atomic) |
| `can_switch_line()`, `set_my_line(text)` | เลือกฝั่งตอนเข้าสู่ระบบ |
| `fn_expire_driver_suspensions()` | ปลดพักงานที่พ้นกำหนด (เรียกตอนเปิดแอป) |
| `current_line()` | ฝั่งของผู้ใช้ปัจจุบัน — หัวใจของ RLS แยกฝั่ง (คืน null ถ้าบัญชีถูกปิด) |

### 3.4 trigger ตัวนับ (0046) — ห้ามเขียนตารางสรุปเอง

`drivers.job_count`, `drivers.job_last_date`, `drivers.first_job_date`, `drivers.last_job_date` และตาราง
`driver_job_combos` ถูกดูแลโดย trigger 4 ตัว:

| trigger | บนตาราง | เมื่อ |
|---|---|---|
| `job_assignments_summary_ins` | `job_assignments` | INSERT |
| `job_assignments_summary_del` | `job_assignments` | DELETE |
| `job_assignments_summary_upd` | `job_assignments` | UPDATE |
| `jobs_summary_upd` | `jobs` | UPDATE |

หลักการ: บวก/ลบตามแถวที่เปลี่ยนจริง (นับครั้งเดียวเสมอ แม้ upsert/MERGE) และล็อก `jobs` (share) → `drivers`
(เรียง id) ก่อนคำนวณ กันตัวเลขคลาดเมื่อหลายคนทำงานพร้อมกัน

**ตรวจความตรงได้ทุกเมื่อ** — รันส่วน "11) ผลตรวจ" ท้ายไฟล์ `0046_exact_driver_summaries.sql` ต้องได้ `0 / 0 / 0`
**ถ้าคลาด** (ไม่ควรเกิด) ซ่อมได้โดยไม่เสียข้อมูล:

```sql
select fn_refresh_driver_job_summary(array(select id from drivers));
select fn_refresh_driver_job_combos(array(select id from drivers));
```

---

## 4. การแก้ฐานข้อมูล (migration)

### 4.1 ขั้นตอนมาตรฐาน

1. **เขียนไฟล์ใหม่** `supabase/migrations/NNNN_ชื่อสั้น.sql` เลขถัดจากไฟล์ล่าสุดบน `origin/main`
   - `git fetch` ก่อนตั้งเลขทุกครั้ง — เคยชนเลขกันมาแล้ว (0044 สองไฟล์ → เปลี่ยนของเราเป็น 0046)
2. **หัวไฟล์ต้องมี**: ปัญหา/เหตุผล, สิ่งที่แก้, ต้องรันหลังไฟล์ไหน, วิธีย้อนกลับ, ผลกระทบต่อแต่ละฝั่ง
3. ห่อด้วย `begin; … commit;` และปิดท้ายด้วย query ผลตรวจ
4. **ทดสอบในเครื่องก่อน** (PGlite — หัวข้อ 9.2) ทั้งกรณีปกติและกรณีขอบ
5. **commit** ไฟล์ (ยังไม่ต้อง push ก็ได้)
6. **รันบน production**: Supabase → SQL Editor → New query → วางทั้งไฟล์ → Run
   - ถ้า Dashboard เตือน "destructive operation" ให้อ่านว่าเตือนบรรทัดไหน (มักเป็น `drop trigger`/`truncate` ของตารางสรุป)
   - เลือกช่วงที่ไม่มีคนอัปโหลด/ลบงาน ถ้าไฟล์มีการนับใหม่ทั้งตาราง
7. **ส่งผลตรวจท้ายไฟล์ให้ผู้ตรวจดู** ต้องตรงตามที่หัวไฟล์บอก
8. รันสคริปต์ทดสอบที่เกี่ยวข้องใน `supabase/tests/` (ถ้ามี) ต้อง PASS ทุกแถว
9. push

### 4.2 ทดสอบความเร็วบน production (EXPLAIN ในบทบาทผู้ใช้จริง)

รันใน SQL Editor — ยกเลิกตัวเองตอนจบ ไม่ทิ้งอะไร (เปลี่ยนอีเมลเป็นบัญชีฝั่งที่ต้องการทดสอบ):

```sql
begin;
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from profiles where email = '<อีเมลบัญชีทดสอบ>'),
                    'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, costs off, summary on)
  select * from drivers_pending_review limit 50;
rollback;
```

เกณฑ์: หน้าหลักทุกหน้าต้อง < 300 ms (statement timeout ของ role authenticated ~8 วินาที — เกินแล้วหน้าเว็บขึ้น
"โหลดข้อมูลไม่สำเร็จ: canceling statement due to statement timeout")

### 4.3 สร้างบัญชีผู้ใช้

ระบบไม่มีหน้าสมัครสมาชิก และตั้งแต่ 0045 บัญชีใหม่เป็น **inactive** จนกว่า admin เปิด (ยกเว้นอีเมลใน `express_team`)

- เชิญ/สร้างผู้ใช้: Dashboard → Authentication → Users → Add user (ตั้งรหัสผ่านเริ่มต้น แจ้งผู้ใช้ให้เปลี่ยน)
- เปิดใช้งาน + กำหนดฝั่ง/สิทธิ์:
  ```sql
  update profiles set is_active = true, business_line = 'EXPRESS', role = 'ops'
   where email = '<อีเมล>';
  ```
- เพิ่มคนเข้าทีม EXPRESS ล่วงหน้า: `insert into express_team (email, role) values ('<อีเมล>', 'admin');`
- ให้สิทธิ์เลือกฝั่งตอนเข้าระบบ: `insert into line_switchers (email) values ('<อีเมล>');`
- ปิด Dashboard → Authentication → "Allow new users to sign up" ไว้เสมอ (0045 ต้องการ)

---

## 5. การ deploy หน้าเว็บ

### 5.1 เตรียมเครื่อง (ครั้งแรก)

```bash
git clone https://github.com/2Klogisticsss/B2B-DriverProfile.git
cd B2B-DriverProfile/apps/web
npm install
cp .env.example .env.local      # ใส่ VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY จาก Dashboard → Settings → API
npx wrangler login              # ล็อกอิน Cloudflare (บัญชีที่มีสิทธิ์ Pages: write ของโปรเจกต์นี้)
npx wrangler whoami             # ต้องเห็นสิทธิ์ pages (write)
```

ค่า `VITE_*` ถูกฝังใน bundle ตอน build — **ไม่มีการตั้ง env บน Cloudflare** เครื่องที่ build ต้องมี `.env.local` ที่ถูกต้อง
(ถ้าไม่มี หน้าเว็บที่ deploy จะต่อฐานข้อมูลไม่ได้)

### 5.2 ขั้นตอน deploy มาตรฐาน (ทุกครั้ง)

```bash
# 0) อยู่บน main และตรงกับ GitHub
git checkout main
git pull --ff-only origin main
git log --oneline -5                # ดูว่ามีอะไรใหม่
git diff --stat <commit-ที่-deploy-ล่าสุด> HEAD -- supabase/migrations   # มี SQL ใหม่ไหม → ถ้ามี รันบน production ก่อน (หัวข้อ 4)

# 1) ตรวจ type และ build
cd apps/web
npx tsc --noEmit
npm run build                       # = tsc --noEmit && vite build  (คำเตือน chunk > 500 kB เป็นเรื่องปกติ)

# 2) deploy
npx wrangler pages deploy dist --project-name=2klogistics-b2b-driverprofile --commit-dirty=true

# 3) รอ CDN กระจาย ~15-20 วินาที แล้วตรวจ (หัวข้อ 5.4)
```

ทางลัด `npm run deploy` = build + deploy (ยังต้องตรวจข้อ 5.4 เอง)

### 5.3 ลำดับเมื่อ commit มีทั้ง SQL และหน้าเว็บ

```
เขียน/ดึงโค้ด → ทดสอบในเครื่อง → รัน SQL บน production → ตรวจผล SQL → build → deploy → ตรวจไฟล์ production → smoke test
```

ก่อน deploy ให้ค้นในโค้ดว่าหน้าเว็บเรียกฟังก์ชันใหม่ (`supabase.rpc('…')`) หรือ view/คอลัมน์ใหม่ไหม
ถ้าเรียกแต่ production ยังไม่มี → หน้านั้นพัง ต้องรัน SQL ก่อน

### 5.4 ตรวจหลัง deploy (บังคับ)

ตรวจว่า production เสิร์ฟไฟล์ชุดเดียวกับ `dist/` ทุกไฟล์ (Git Bash):

```bash
cd apps/web
P=https://2klogistics-b2b-driverprofile.pages.dev
curl -s "$P/" | cmp - dist/index.html && echo "INDEX MATCH"
for a in $(grep -o 'assets/[^"]*' dist/index.html); do
  curl -s "$P/$a" | cmp - "dist/$a" && echo "OK $a"
done
curl -sI "$P/" | grep -i "x-frame-options\|content-security-policy"   # ต้องเห็น DENY / frame-ancestors 'none'
curl -s "$P/demo/drivers.json" | head -c 15                            # ต้องได้ <!doctype html ไม่ใช่ JSON
```

จากนั้น smoke test ในเบราว์เซอร์ (ทั้งบัญชี TRANSPORT และ EXPRESS):
เข้าสู่ระบบ → ป้ายฝั่งถูกต้อง → รายชื่อ พขร. → โปรไฟล์ → หา พขร. → รอประเมิน → ไม่มี error ใน Console

### 5.5 ย้อนกลับ (rollback) หน้าเว็บ

- เร็วที่สุด: Cloudflare Dashboard → Workers & Pages → `2klogistics-b2b-driverprofile` → Deployments →
  เลือก deployment ก่อนหน้า → **Rollback**
- หรือ checkout commit ก่อนหน้า แล้ว build + deploy ใหม่ตามข้อ 5.2
- ถ้าปัญหามาจาก SQL: เขียน migration ใหม่ย้อนผล (ดูวิธีในหัวไฟล์ migration นั้น) — ห้ามแก้ไฟล์เดิม

### 5.6 deploy จากเครื่องที่เข้า GitHub ไม่ได้

เคยเจอเครือข่ายบริษัทบล็อก github.com (DNS ได้ แต่ TCP 443/22 ถูกบล็อก) ทั้งที่ Cloudflare/npm ใช้ได้:

- ต่อ hotspot มือถือ / VPN แล้ว `git pull` ตามปกติ หรือ
- deploy จากเครื่องที่มี commit ล่าสุดแทน (deploy ไม่ต้องใช้ GitHub — ใช้แค่ Cloudflare)
- **ห้าม** deploy โค้ดที่ไม่ตรงกับ `origin/main` แล้วค่อยตาม push ทีหลังโดยไม่บันทึก

---

## 6. การแยกฝั่ง TRANSPORT / EXPRESS

| ชื่อที่แสดง | ค่าในฐานข้อมูล | สีป้าย |
|---|---|---|
| TRANSPORT | `B2B` | ฟ้า |
| EXPRESS | `EXPRESS` | ม่วง |

กลไก (0039 เป็นต้นมา):

- ผู้ใช้หนึ่งบัญชีอยู่ได้ฝั่งเดียว (`profiles.business_line`) → `current_line()` คืนค่านี้
- **ทุกตารางข้อมูลมี policy RESTRICTIVE** `business_line = current_line()` (ของ `jobs` ใช้ `segment`) —
  มองไม่เห็นและเขียนไม่ได้ข้ามฝั่ง แม้รู้ id
- trigger `jobs_same_line_refs` กันเที่ยวอ้างลูกค้า/รถ/ประเภทรถ/ชุดนำเข้าของอีกฝั่ง
- พขร. แยกโปรไฟล์ต่อฝั่ง (คนเดียวกันวิ่งสองฝั่ง = สองแถว) ข้อมูลอ้างอิงทั้งหมดแยกต่อฝั่ง
- id/hash ของฝั่ง EXPRESS มี prefix ฝั่งผสม (`detUuid` + `lineKey`) ฝั่ง B2B ใช้สูตรเดิม → **hash ของ TRANSPORT ห้ามเปลี่ยน**
  (ไม่งั้นอัปโหลดไฟล์เดิมซ้ำจะได้ข้อมูลซ้ำ)
- ไฟล์อัปโหลด: คอลัมน์ "ประเภท" ต้องตรงกับฝั่งบัญชี (รับทั้ง `B2B` และ `TRANSPORT`) ถ้าไม่มีคอลัมน์นี้ ระบบดูรูปแบบหัวตาราง —
  ไฟล์แบบ TRANSPORT (มีราคารับ/ราคาจ่าย/ลำดับงาน) ถูกปฏิเสธทั้งชีตในบัญชี EXPRESS และกลับกัน
- บัญชีใน `line_switchers` เลือกฝั่งได้ตอนเข้าสู่ระบบ (เปลี่ยน `business_line` ของตัวเองผ่าน `set_my_line`)

**ตรวจการรั่วข้ามฝั่ง** (ต้องได้ 0 ทุกค่า):

```sql
select
  (select count(*) from job_assignments a join jobs j on j.id = a.job_id
     join drivers d on d.id = a.driver_id where d.business_line <> j.segment)            as asg_cross_line,
  (select count(*) from jobs j join customers c on c.id = j.customer_id
     where c.business_line <> j.segment)                                                   as job_customer_cross,
  (select count(*) from driver_job_combos k join drivers d on d.id = k.driver_id
     where k.business_line <> d.business_line)                                             as combos_cross;
```

---

## 7. บัญชีผู้ใช้และสิทธิ์

| role | ทำอะไรได้ |
|---|---|
| `viewer` | ดูข้อมูลฝั่งตัวเอง, ปักหมุด พขร. |
| `ops` | + ให้คะแนน, แก้ข้อมูล พขร./งาน, อัปโหลดไฟล์ (`can_write_master()`) |
| `hr` | เท่า `ops` + ดูข้อมูลอ่อนไหว (`driver_private`, รูปเอกสาร — `can_see_pii()`) |
| `admin` | เท่า `hr` + ยกเลิก (void) ใบประเมิน, เห็นใบที่ถูกยกเลิก, เปลี่ยน `is_active`/`role` ของบัญชีอื่น |

ใบประเมินลบไม่ได้ทั้งระบบ ผู้ให้คะแนนแก้ใบตัวเองได้ภายใน 24 ชั่วโมงเฉพาะเหตุผล/รายละเอียด (0045)
ทีม EXPRESS ทั้งทีมเป็น `admin` ของฝั่ง EXPRESS (0040) — สิทธิ์ admin ไม่ข้ามฝั่ง

- หน้า "บันทึกกิจกรรม" ดูได้เฉพาะอีเมลใน allowlist ของฟังก์ชัน `can_see_activity_log()` (ไม่ผูกกับ role)
- บัญชีที่ `is_active = false` มองไม่เห็นข้อมูลฝั่งใดเลย (0045)
- ผู้ใช้แก้ `email`, `id`, `is_active`, `role` ของตัวเองไม่ได้ (trigger `profiles_guard`)
- รหัสผ่านเริ่มต้นที่แจกให้ผู้ใช้ห้ามเขียนในเอกสารหรือ repo

---

## 8. ข้อมูลส่วนบุคคลและไฟล์ที่ห้ามหลุด

| ไฟล์/โฟลเดอร์ | มีอะไร | กฎ |
|---|---|---|
| `data/out/` | CSV จาก ETL: ชื่อ เบอร์ เลขบัญชี พขร. จริง | ห้าม commit (gitignore แล้ว) |
| `demo-data/` | JSON โหมดทดลอง: ชื่อ+เบอร์ พขร. จริง | ห้าม commit, **ห้ามย้ายเข้า `apps/web/`** |
| `*.xlsx` ที่รากของ repo | ไฟล์งานจริง | ห้าม commit ไฟล์ข้อมูลจริงเพิ่ม |
| `apps/web/.env.local` | URL + anon key | ห้าม commit |

เหตุการณ์จริง: เคยเก็บข้อมูลโหมดทดลองไว้ที่ `apps/web/public/demo/` แล้ว Vite คัดลอกขึ้น production ให้ดึงได้โดยไม่ต้อง
ล็อกอินอยู่ไม่กี่นาที → ย้ายไป `demo-data/` นอก `apps/web/` และเสิร์ฟผ่าน dev server เฉพาะ `--mode demo`
(ดู `apps/web/vite.config.ts`) ตรวจซ้ำได้ด้วยคำสั่งสุดท้ายในหัวข้อ 5.4

โหมดทดลอง: `npm run dev:demo` (ตั้ง `VITE_DEMO_LINE=EXPRESS` เพื่อดูฝั่ง EXPRESS) — ใช้ในเครื่องเท่านั้น ไม่มี RLS

---

## 9. การทดสอบก่อน deploy

### 9.1 ทุกครั้ง

- `npx tsc --noEmit` และ `npm run build` ผ่าน
- ทดสอบในเบราว์เซอร์ทั้งสองฝั่ง (dev หรือ demo mode) — Console ต้องไม่มี error

### 9.2 เมื่อแก้ SQL

- ทดสอบใน **PGlite** (`@electric-sql/pglite` — Postgres ในเครื่อง ไม่ต้องติดตั้ง server):
  สร้าง schema จำลองเฉพาะตารางที่เกี่ยว → รัน migration → ยิงทุกกรณี → เทียบกับการนับจากของจริง
- แสดงให้เห็นว่าบั๊กเดิม **เกิดจริง** ก่อนแก้ และ **หายจริง** หลังแก้ (เทียบก่อน/หลังในสคริปต์เดียว)
- วัดเวลาก่อน/หลัง ถ้าแตะ trigger หรือ query ที่หน้าเว็บใช้
- ข้อจำกัด: PGlite มีการเชื่อมต่อเดียว — ทดสอบกรณีผู้ใช้พร้อมกันไม่ได้ ต้องออกแบบลำดับล็อกและให้คนรีวิว

### 9.3 บน production (ไม่ทิ้งข้อมูล)

- `supabase/tests/mock_test_0046.sql` — สร้าง พขร./เที่ยวปลอม ลองทุกกรณีของ trigger ตัวนับ แล้วยกเลิกทั้งหมด
  ผลต้อง PASS ครบ 12 แถว (แถวสุดท้ายยืนยันว่าไม่มีข้อมูลปลอมค้าง)
- รูปแบบเดียวกันใช้กับการทดสอบอื่นได้: ทำงานใน sub-block แล้ว `raise exception` รหัสเฉพาะเพื่อยกเลิก เก็บผลไว้ในตัวแปร

### 9.4 รีวิวโค้ด

- CodeRabbit CLI (ติดตั้งที่ `%LOCALAPPDATA%\Programs\coderabbit\coderabbit.exe`):
  `coderabbit review --agent --uncommitted --include-untracked` หรือ `--base-commit <sha>`
- ตรวจสอบทุกข้อที่รีวิวเจอกับโค้ดจริงก่อนแก้ — บางข้อเป็นทฤษฎีที่หน้าเว็บไม่มีทางเกิด ให้ระบุผลกระทบจริงก่อนตัดสินใจ

---

## 10. ความจุ ประสิทธิภาพ และการสำรองข้อมูล

### 10.1 ความจุ (ณ 2026-11)

| รายการ | ค่า |
|---|---|
| ขนาดฐานข้อมูล | ~96 MB จาก 500 MB (แผน Free) |
| เที่ยว TRANSPORT | 7,995 |
| เที่ยว EXPRESS | 72,042 |
| แถว `driver_job_combos` | ~14,700 |

ตรวจขนาด: `select pg_size_pretty(pg_database_size(current_database()));`
ถ้าเกิน ~400 MB ให้วางแผนอัปเกรดแผนหรือย้ายข้อมูลเก่า

### 10.2 ประสิทธิภาพเป้าหมาย (วัดบน production)

| หน้า | เวลา DB |
|---|---|
| รอประเมิน (`drivers_pending_review`) | ~45 ms |
| รายชื่อ พขร. (`driver_directory`) | ~170 ms |
| หา พขร. (`search_drivers`) | ~195 ms |
| นำเข้า 1,000 แถว (trigger) | ~65 ms ต่อชุด |

ความเร็วมาจากตัวสรุปที่ trigger ดูแล (0042/0043/0046) — ห้ามเขียน query ใหม่ที่วนอ่าน `jobs` ทั้งตารางทุกครั้งที่เปิดหน้า

### 10.3 สำรองข้อมูล

- แผน Free **ไม่มี backup ที่กู้คืนเองได้** — ก่อน migration ใหญ่หรือการลบข้อมูลจำนวนมาก ให้ export ตารางสำคัญ
  (Table Editor → Export CSV: `drivers`, `jobs`, `job_assignments`, `driver_ratings`, `rating_scores`, `driver_private`)
  เก็บในที่ปลอดภัยของบริษัท (ไม่ใช่ repo)
- ไฟล์ Excel ต้นฉบับคือแหล่งข้อมูลสำรองของเที่ยวงาน — อัปโหลดซ้ำได้โดยไม่เกิดข้อมูลซ้ำ (row_hash)
- โปรเจกต์ Free ที่ไม่มีการใช้งานต่อเนื่องอาจถูก Supabase หยุดชั่วคราว — ถ้าเว็บต่อฐานข้อมูลไม่ได้ ให้เช็ก Dashboard ก่อน

---

## 11. แก้ปัญหาที่เคยเจอ

| อาการ | สาเหตุ | แก้ |
|---|---|---|
| หน้าเว็บ: "canceling statement due to statement timeout" | query อ่านข้อมูลเยอะเกิน ~8 วินาที | EXPLAIN ตามหัวข้อ 4.2 แล้วทำตัวสรุป/ดัชนี (แบบ 0042/0043) |
| SQL Editor: "upstream timeout" | query ใน Editor นานเกิน | แบ่งงานเป็นชุด หรือรันส่วนหนักแยก |
| `git pull`: Failed to connect to github.com port 443 | เครือข่ายบล็อก GitHub | hotspot/VPN หรือให้ IT เปิด `github.com`, `api.github.com`, `codeload.github.com`, `objects.githubusercontent.com` |
| `git push` rejected (fetch first) | มีคนอื่น push ก่อน | `git fetch` → ดู commit ใหม่ (โดยเฉพาะ migration และเลขที่ชน) → `git rebase origin/main` → ทดสอบ → push |
| ผู้ใช้ login ไม่ได้ | ไม่มีบัญชีใน `auth.users`, หรือ `is_active = false` | สร้าง/เปิดตามหัวข้อ 4.3 |
| ผู้ใช้เห็นข้อมูลว่างเปล่าทั้งระบบ | `current_line()` เป็น null (บัญชีปิด/ไม่มี profile) | ตรวจ `profiles` ของคนนั้น |
| ป้ายฝั่งล้นแถบเมนู | ข้อความยาว | ป้ายอยู่ใต้ชื่อระบบใน `.brand-mark .txt` แล้ว |
| อัปโหลดไฟล์แล้วแถวไม่ผ่านทั้งชีต | ไฟล์ผิดฝั่ง (หัวตาราง/คอลัมน์ "ประเภท") | ใช้เทมเพลตของฝั่งตัวเองจากหน้าอัปโหลด |
| ตัวเลขจำนวนเที่ยวไม่ตรง | ไม่ควรเกิดหลัง 0046 | รันผลตรวจท้าย 0046 → ถ้าไม่เป็น 0 ใช้คำสั่งซ่อมในหัวข้อ 3.4 แล้วแจ้งผู้พัฒนา |

---

## 12. ประวัติ migration ที่สำคัญ

ทุกไฟล์ถึง **0046 รันบน production แล้ว** (ตรวจ 2026-11-25)

| ไฟล์ | สาระ |
|---|---|
| 0001–0003 | schema หลัก, RLS, view/ฟังก์ชันค้นหา |
| 0004, 0031 | สถานะ พขร. + พักงานมีกำหนด |
| 0008, 0021, 0035–0038 | บันทึกกิจกรรม, allowlist, session เข้าใช้งาน (เก็บ 60 วัน) |
| 0020 | รูปเอกสาร พขร. (Storage private) |
| 0032, 0033 | แก้ตาม Security Advisor |
| 0034 | ปักหมุด พขร. |
| **0039** | **แยกฝั่ง B2B/EXPRESS ทั้งระบบ** (`current_line()`, policy RESTRICTIVE, same-line trigger) |
| 0040 | ทีม EXPRESS (`express_team`) |
| 0041–0043 | ความเร็ว: ตัวสรุป `job_count` และ `driver_job_combos` |
| 0044 | `line_switchers` — เลือกฝั่งตอนเข้าสู่ระบบ |
| 0045 | ปิดช่องโหว่ (profiles guard, บัญชีใหม่ inactive, ratings guard, bucket จำกัดชนิดไฟล์) |
| **0046** | trigger ตัวนับถูกต้องทุกกรณี (upsert/MERGE/พร้อมกัน) — เดิมเขียนเป็น 0044 แล้วเปลี่ยนเลขเพราะชน |
| 0047 | ปลดพักงานตั้งแต่ 00:00 น. เวลาไทยของวันครบกำหนด |
| 0048 | ข้อมูลสด: trigger ส่งสัญญาณ Realtime Broadcast ช่อง private `data-changes` (≤1 ข้อความ/transaction) แอปรับแล้วดึงหน้าที่เปิดอยู่ใหม่ (`App.tsx`) — ตารางย่อยรายวันของ `realtime.messages` Realtime สร้างเองตอนมีแอปต่อเข้าครั้งแรก (ต่อครั้งแรกได้ `MissingPartition` แล้วต่อใหม่ผ่าน) ก่อนหน้านั้นผลตรวจ `test_message_sent` เป็น 0 ได้ ไม่ใช่ปัญหา |

ตรวจว่า production มี migration ล่าสุดหรือยัง (ตัวอย่าง):

```sql
select to_regclass('public.line_switchers') is not null                          as has_0044,
       exists (select 1 from pg_trigger where tgname = 'profiles_guard')         as has_0045,
       exists (select 1 from pg_trigger where tgname = 'jobs_summary_upd')       as has_0046;
```

---

## 13. Checklist

### ก่อน deploy

- [ ] `git pull --ff-only origin main` สำเร็จ และ HEAD = `origin/main`
- [ ] ดู commit ใหม่ทั้งหมด — มีไฟล์ใน `supabase/migrations/` ไหม
- [ ] ถ้ามี: รัน SQL บน production แล้ว + ผลตรวจท้ายไฟล์ถูกต้อง
- [ ] `npx tsc --noEmit` ผ่าน
- [ ] `npm run build` ผ่าน
- [ ] `apps/web/.env.local` ชี้ไป Supabase production
- [ ] ไม่มีไฟล์ข้อมูลจริงใน `apps/web/public/`
- [ ] ได้รับคำสั่ง deploy แล้ว

### หลัง deploy

- [ ] `index.html` และทุกไฟล์ใน `assets/` บน production ตรงกับ `dist/`
- [ ] header `X-Frame-Options: DENY` ยังอยู่
- [ ] `/demo/*.json` คืน HTML ไม่ใช่ข้อมูล
- [ ] smoke test บัญชี TRANSPORT และ EXPRESS ผ่าน ไม่มี error ใน Console
- [ ] บันทึกว่า deploy commit ไหน เมื่อไร

### หลังแก้ฐานข้อมูล

- [ ] ผลตรวจท้าย migration ถูกต้อง
- [ ] ตรวจการรั่วข้ามฝั่ง (หัวข้อ 6) = 0
- [ ] ผลตรวจ 0046 = 0 / 0 / 0
- [ ] ความเร็วหน้าหลักไม่แย่ลง (หัวข้อ 4.2)
- [ ] commit ไฟล์ migration และ push
