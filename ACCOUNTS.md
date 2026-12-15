# บัญชีและบริการที่ใช้ — 2K Driver Profile

รวมทุกบริการที่ระบบนี้ใช้ อยู่ที่ไหน ใครถือบัญชี และตั้งค่าอะไรไว้ที่ใด
**ไฟล์นี้ไม่มีรหัสผ่านหรือ key ลับ และห้ามเพิ่มเข้ามา** ให้เก็บไว้ในที่เก็บรหัสผ่านขององค์กร

อัปเดตล่าสุด: 2026-12-15

---

## ภาพรวม

| บริการ | ใช้ทำอะไร | บัญชีที่ถือ | ลิงก์ |
|---|---|---|---|
| Supabase | ฐานข้อมูล, ระบบล็อกอิน, เก็บรูปเอกสาร | องค์กร **2Klogistic** (แพ็กเกจ Free) | <https://supabase.com/dashboard/project/tkfxthbxigfzcwjfvxxy> |
| Cloudflare Pages | โฮสต์หน้าเว็บ | awirut.tan@2klogistics.co.th | <https://dash.cloudflare.com> > Workers & Pages > `2klogistics-b2b-driverprofile` |
| GitHub | เก็บซอร์สโค้ด | องค์กร **2Klogisticsss** | <https://github.com/2Klogisticsss/B2B-DriverProfile> |
| Google Fonts | ฟอนต์ Prompt, IBM Plex Mono | ไม่ต้องใช้บัญชี | โหลดจาก `fonts.googleapis.com` ใน `apps/web/index.html` |
| SheetJS CDN | ไลบรารีอ่านไฟล์ Excel | ไม่ต้องใช้บัญชี | `cdn.sheetjs.com` (ใน `apps/web/package.json`) |

**เว็บที่ผู้ใช้เข้า:** <https://2klogistics-b2b-driverprofile.pages.dev> ใช้โดเมนฟรีของ Cloudflare ไม่ได้จดโดเมนเอง

---

## 1. Supabase — ฐานข้อมูลและระบบล็อกอิน

- **องค์กร:** 2Klogistic (Free)
- **โปรเจกต์:** B2B-DriverProfile
- **Project ref:** `tkfxthbxigfzcwjfvxxy`
- **URL:** `https://tkfxthbxigfzcwjfvxxy.supabase.co`

### ส่วนที่ใช้

| ส่วน | ที่อยู่ใน Dashboard | หมายเหตุ |
|---|---|---|
| ฐานข้อมูล (Postgres) | Table Editor / SQL Editor | โครงสร้างทั้งหมดมาจาก `supabase/migrations/0001` ถึง `0047` รันตามลำดับใน SQL Editor |
| ระบบล็อกอิน | Authentication > Users | ผู้ใช้ล็อกอินด้วยอีเมลและรหัสผ่าน |
| รูปเอกสาร พขร. | Storage > `driver-documents` | เป็น bucket ส่วนตัว (private) รับเฉพาะไฟล์ JPEG ไม่เกิน 5 MB |

### ค่าที่ตั้งไว้ใน Dashboard (ไม่ได้อยู่ใน git ต้องตั้งเอง)

ไปที่ Authentication > Sign In / Providers:

- **Allow new users to sign up: ปิด** เพิ่มผู้ใช้ได้ทางเดียวคือ Add user หรือ Invite
- **Confirm email: เปิด**
- **ผู้ให้บริการล็อกอิน:** เปิดเฉพาะ Email

### Key

| Key | อยู่ที่ไหน | เปิดเผยได้ไหม |
|---|---|---|
| anon (public) key | Project Settings > API และในไฟล์ `apps/web/.env.local` | ได้ เพราะถูกฝังอยู่ในหน้าเว็บอยู่แล้ว สิทธิ์จริงคุมด้วย RLS ในฐานข้อมูล |
| service_role key | Project Settings > API | **ห้ามเด็ดขาด** key นี้ข้ามสิทธิ์ทั้งหมด ห้ามใส่ใน `.env`, ห้ามใส่ในโค้ด และห้ามส่งในแชท |

### บัญชีผู้ใช้ระบบ

ดูรายชื่อและสิทธิ์ปัจจุบันด้วย:

```sql
select email, business_line, role, is_active from profiles order by business_line, email;
```

ตารางที่ใช้กำหนดสิทธิ์ แก้ได้จาก SQL Editor เท่านั้น ผู้ใช้หน้าเว็บอ่านหรือแก้ไม่ได้:

| ตาราง / ที่อยู่ | ใช้ทำอะไร |
|---|---|
| `express_team` | อีเมลที่สมัครแล้วจะถูกจัดเข้าแผนก EXPRESS และเปิดบัญชีให้อัตโนมัติ |
| `line_switchers` | อีเมลที่เลือกแผนกได้ตอนล็อกอิน มี awirut.tan@, datacenter@ และ kritpat.t@ |
| ฟังก์ชัน `can_see_activity_log()` (migration 0045) | อีเมลที่ดูหน้าบันทึกกิจกรรมได้ คือ 3 อีเมลเดียวกับข้างบน |

### เพิ่มผู้ใช้ใหม่

1. **ถ้าเป็นคนแผนก EXPRESS** ให้ทำขั้นนี้**ก่อน**ข้อ 2:
   ```sql
   insert into express_team (email, note) values ('<อีเมล>', '<ชื่อ> — <ตำแหน่ง>');
   ```
2. Authentication > Users > **Add user** หรือ **Invite**
3. **ถ้าเป็นคนแผนก TRANSPORT** ต้องเปิดบัญชีเอง เพราะบัญชีใหม่เริ่มต้นแบบปิดไว้:
   ```sql
   update profiles set is_active = true where email = '<อีเมล>';
   ```

---

## 2. Cloudflare Pages — โฮสต์หน้าเว็บ

- **บัญชี:** awirut.tan@2klogistics.co.th
- **โปรเจกต์ Pages:** `2klogistics-b2b-driverprofile`
- **URL:** <https://2klogistics-b2b-driverprofile.pages.dev>
- **ไฟล์ตั้งค่าใน repo:**
  - `apps/web/wrangler.toml` เก็บชื่อโปรเจกต์และวิธี deploy
  - `apps/web/public/_redirects` ทำให้ทุก path เปิดหน้าแอปได้
  - `apps/web/public/_headers` header ความปลอดภัย กันเว็บอื่นฝังหน้าใน iframe

### Deploy

Deploy จากเครื่องที่ล็อกอิน Cloudflare ไว้แล้วเท่านั้น ยังไม่มีระบบ deploy อัตโนมัติจาก GitHub

```bash
cd apps/web
npx wrangler login     # ครั้งแรกบนเครื่องนั้น
npm ci
npm run deploy         # build แล้วอัปโหลด
```

**เครื่องที่ deploy ต้องมีไฟล์ `apps/web/.env.local`** ถ้าไม่มี เว็บจริงจะกลายเป็นหน้าขาว:

```
VITE_SUPABASE_URL=https://tkfxthbxigfzcwjfvxxy.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key จาก Supabase > Project Settings > API>
```

ไฟล์นี้อยู่ใน `.gitignore` จึงไม่ถูกเก็บใน git ต้องสร้างเองบนแต่ละเครื่อง

**ย้อนกลับไปเวอร์ชันก่อน:** Cloudflare Dashboard > Workers & Pages > `2klogistics-b2b-driverprofile` > Deployments > เลือกเวอร์ชันที่ต้องการ > Rollback

---

## 3. GitHub — ซอร์สโค้ด

- **Repo:** <https://github.com/2Klogisticsss/B2B-DriverProfile>
- **Branch หลัก:** `main`
- ไม่มี GitHub Actions และไม่มี secret เก็บอยู่ใน GitHub

### ไฟล์ที่ห้าม commit (อยู่ใน `.gitignore` แล้ว)

| ไฟล์ / โฟลเดอร์ | เหตุผล |
|---|---|
| `.env`, `.env.local` | ค่าเชื่อมต่อ Supabase |
| `*.xlsx` | ไฟล์งานต้นฉบับ มีชื่อและเบอร์โทร พขร. |
| `data/out/`, `demo-data/` | ข้อมูลที่แปลงจาก Excel มีข้อมูลส่วนบุคคล |

---

## สิ่งที่อยู่นอก git (ถ้าหายต้องตั้งใหม่)

| อะไร | อยู่ที่ไหน |
|---|---|
| ค่า Auth (ปิดการสมัคร, ยืนยันอีเมล) | Supabase Dashboard > Authentication |
| บัญชีผู้ใช้และรหัสผ่าน | Supabase Auth |
| รูปเอกสาร พขร. | Supabase Storage `driver-documents` |
| ข้อมูลทั้งหมด (พขร., งาน, คะแนน) | ฐานข้อมูล Supabase |
| `apps/web/.env.local` | บนเครื่องที่ใช้ deploy |
| การล็อกอิน Cloudflare (`wrangler login`) | บนเครื่องที่ใช้ deploy |
