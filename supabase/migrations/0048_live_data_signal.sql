-- =============================================================================
-- 0048_live_data_signal.sql
--
-- ให้แอปที่เปิดอยู่ทุกเครื่องเห็นข้อมูลที่คนอื่นแก้ทันที (realtime) ไม่ต้องรอเปลี่ยนหน้าหรือเปิดแอปใหม่
--
-- ทำงานยังไง:
--   แถวในตารางที่หน้าเว็บแสดงเปลี่ยน (เพิ่ม/แก้/ลบ) → ส่งสัญญาณ "changed" ทาง Supabase Realtime
--   (Broadcast) ช่อง 'data-changes' → แอปที่เปิดอยู่ดึงข้อมูลของหน้าที่เปิดอยู่ใหม่ผ่าน API เดิม
--   สัญญาณไม่มีข้อมูลอะไรเลย (payload ว่าง) สิทธิ์ RLS และการแยกฝั่งจึงเหมือนเดิมทุกอย่าง
--
-- ทำไมไม่ใช้ Postgres Changes (alter publication supabase_realtime add table ...):
--   แบบนั้นส่ง 1 ข้อความต่อ 1 แถว และ Realtime ต้องเช็ค RLS ทีละแถวต่อผู้ใช้ทุกคน — นำเข้าไฟล์
--   5,000 เที่ยวตอนมีคนเปิดแอป 10 คน = 50,000 ข้อความ เกินโควตาแผน Free ได้ง่าย
--   ไฟล์นี้ส่งไม่เกิน 1 ข้อความต่อ 1 transaction (1 คำสั่งจากหน้าเว็บ = 1 transaction)
--
-- ความปลอดภัย:
--   - ช่องเป็น private: รับได้เฉพาะผู้ใช้ที่ล็อกอินแล้ว (policy บน realtime.messages ด้านล่าง)
--   - ส่งไม่สำเร็จ (Realtime มีปัญหา) ต้องไม่ทำให้บันทึกข้อมูลไม่ได้ — กลืน error เหลือแค่ warning
--     แอปยังดึงใหม่ตอนกลับเข้าแอป/เปลี่ยนหน้าเหมือนเดิม
--
-- ตารางที่ไม่ผูก: user_activity_sessions (เขียนทุก heartbeat — ทุกเครื่องจะดึงใหม่ไม่หยุด),
--   driver_job_combos (trigger ดูแล เปลี่ยนพร้อม jobs/job_assignments เสมอ), import_batches (มาพร้อม jobs),
--   profiles และตารางตั้งค่าที่แก้จาก SQL Editor เท่านั้น
--
-- ต้องรันหลัง 0047 — รันซ้ำได้ ไม่แตะข้อมูลเดิม
-- ผลกระทบต่อฝั่ง: เหมือนกันทั้งสองฝั่ง (สัญญาณไม่ระบุฝั่ง ฝั่งที่ไม่เกี่ยวแค่ดึงใหม่แล้วได้ข้อมูลเดิม)
-- ผลตรวจท้ายไฟล์: triggers = 14, has_policy = true, test_message_sent >= 1
--
-- ย้อนกลับ (trigger ทั้ง 14 ตัวหายไปพร้อมฟังก์ชัน):
--   drop function if exists public.fn_notify_data_changed() cascade;
--   drop policy if exists "data-changes: logged-in users receive" on realtime.messages;
-- =============================================================================

begin;

create or replace function public.fn_notify_data_changed() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- 1 ข้อความต่อ transaction: แถวแรกส่งแล้วตั้งธง แถวถัดไป (ตารางไหนก็ตาม) เห็นธงแล้วข้าม
  -- ธงตั้งแบบ is_local จึงหายเองตอนจบ transaction
  if current_setting('app.data_changed_sent', true) is distinct from '1' then
    perform set_config('app.data_changed_sent', '1', true);
    begin
      perform realtime.send('{}'::jsonb, 'changed', 'data-changes', true);
    exception when others then
      raise warning 'fn_notify_data_changed: %', sqlerrm;
    end;
  end if;
  return null;
end $$;

revoke execute on function public.fn_notify_data_changed() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'drivers', 'driver_private', 'driver_phones', 'driver_contacts', 'driver_aliases',
    'driver_status_history', 'driver_favorites', 'jobs', 'job_assignments',
    'driver_ratings', 'rating_scores', 'customers', 'vehicle_types', 'vehicles'
  ] loop
    execute format('drop trigger if exists trg_notify_data_changed on public.%I', t);
    execute format(
      'create trigger trg_notify_data_changed after insert or update or delete on public.%I
         for each row execute function public.fn_notify_data_changed()', t);
  end loop;
end $$;

drop policy if exists "data-changes: logged-in users receive" on realtime.messages;
create policy "data-changes: logged-in users receive" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'data-changes' and extension = 'broadcast');

-- ส่งสัญญาณทดสอบ 1 ครั้ง เพื่อยืนยันว่า realtime.send ใช้ได้ในโปรเจกต์นี้
-- (แอปที่เปิดอยู่แค่ดึงข้อมูลใหม่หนึ่งรอบ — ถ้าไม่มีฟังก์ชันนี้ ทั้งไฟล์จะ error และไม่ commit)
select realtime.send('{}'::jsonb, 'changed', 'data-changes', true);

commit;

-- ผลตรวจ: triggers = 14, has_policy = true, test_message_sent >= 1
-- (test_message_sent = 0 แปลว่า Realtime เก็บข้อความไม่ได้ — ข้อมูลยังบันทึกได้ปกติ แต่แอปจะไม่อัปเดตเอง)
select
  (select count(*) from pg_trigger where tgname = 'trg_notify_data_changed') as triggers,
  exists (select 1 from pg_policies
           where schemaname = 'realtime' and tablename = 'messages'
             and policyname = 'data-changes: logged-in users receive') as has_policy,
  (select count(*) from realtime.messages
    where topic = 'data-changes' and inserted_at > now() - interval '10 minutes') as test_message_sent;
