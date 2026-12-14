-- =============================================================================
-- 0047_suspension_end_thai_date.sql
--
-- วันครบกำหนดพักงานให้ตรงกับที่หน้าเว็บบอก และใช้วันที่ตามเวลาไทย
--
-- ปัญหาเดิม (0031) ใช้เงื่อนไข status_until < current_date ผิดสองจุดซ้อนกัน:
--   1) current_date ของ Supabase เป็นเวลา UTC — ช่วงเที่ยงคืนถึง 07:00 น. ของไทย
--      ฐานข้อมูลยังถือว่าเป็น "เมื่อวาน" อยู่
--   2) "<" ทำให้ปลดพักงานวันถัดจาก status_until ทั้งที่หน้าเว็บบอกว่า "ระบบจะปรับสถานะ
--      ใช้งาน อัตโนมัติ วันที่ <status_until>" (StatusDialog) และขึ้น "ครบกำหนดแล้ว"
--      ตั้งแต่วันนั้น (คอมเมนต์คอลัมน์ใน 0031 ก็เขียนไว้แบบเดียวกัน)
--   รวมกันแล้ว พขร. ถูกพักนานกว่าที่บอกไว้ได้ถึง 31 ชั่วโมง
--
-- แก้: ปลดพักงานตั้งแต่ 00:00 น. เวลาไทยของวัน status_until
--   - ผู้ที่ status_until เป็นวันนี้จะกลับเป็น "ใช้งาน" ทันทีที่รันไฟล์นี้ (ตรงกับที่หน้าเว็บบอกไว้แล้ว)
--   - view ทุกตัวเรียก driver_effective_status() อยู่แล้ว จึงไม่ต้องสร้าง view ใหม่
--
-- create or replace คงสิทธิ์ (grant) เดิมไว้ แต่ล้างค่า set search_path ที่ 0032 ตั้งด้วย
-- alter function ไว้ — จึงต้องเขียน set search_path ซ้ำในตัวนิยามด้วย
-- =============================================================================

create or replace function driver_effective_status(p_status driver_status, p_status_until date)
returns driver_status
language sql stable
set search_path = public
as $$
  select case
    when p_status = 'inactive' and p_status_until is not null
         and p_status_until <= (now() at time zone 'Asia/Bangkok')::date
      then 'active'::driver_status
    else p_status
  end
$$;

create or replace function fn_expire_driver_suspensions() returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform set_config('app.auto_expire', 'true', true);
  update drivers
  set status = 'active',
      status_reason = null,
      status_until = null
  where status = 'inactive'
    and status_until is not null
    and status_until <= (now() at time zone 'Asia/Bangkok')::date;
end $$;

-- ซ่อมแถวที่ครบกำหนดแล้วตามกฎใหม่ทันที ไม่ต้องรอให้มีคนเปิดแอป
select fn_expire_driver_suspensions();

-- เช็คตัวเอง: ครบกำหนดวันนี้ = ใช้งาน, พรุ่งนี้ = ยังพักงาน (ผิดจะ error และไม่ commit)
do $$
declare
  today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  assert driver_effective_status('inactive', today) = 'active', 'ครบกำหนดวันนี้ต้องเป็น active';
  assert driver_effective_status('inactive', today + 1) = 'inactive', 'พรุ่งนี้ต้องยังพักงาน';
  assert driver_effective_status('inactive', null) = 'inactive', 'ไม่กำหนดเวลาต้องยังพักงาน';
end $$;
