-- 0046: ตัวเลขสรุปของ พขร. (0042 job_count/job_last_date, 0043 driver_job_combos) ถูกต้องทุกกรณี
--
-- ปัญหาที่ CodeRabbit พบใน 0042/0043 (หน้าเว็บปัจจุบันยังไม่เข้าเงื่อนไข แต่ปิดให้หมด):
--   1) คำสั่งเดียวที่ทั้ง "เพิ่ม" และ "แก้" เที่ยวของคนขับคนเดียวกัน (INSERT ... ON CONFLICT DO UPDATE
--      หรือ MERGE) — trigger ฝั่งแก้นับใหม่จากตารางซึ่งเห็นแถวที่เพิ่งเพิ่มแล้ว จากนั้น trigger ฝั่งเพิ่ม
--      บวกซ้ำอีกรอบ → จำนวนเที่ยว/ราคาจ่ายเกินจริง
--   2) ผู้ใช้ 2 คนเพิ่มและลบเที่ยวของคนขับคนเดียวกันพร้อมกัน — ฝั่งที่นับใหม่ใช้ข้อมูลก่อนอีกฝั่ง commit
--      แล้วเขียนทับ → ตัวเลขคลาด
--
-- แก้:
--   ก) ทุกการเปลี่ยนแปลงเป็น "บวก/ลบ" ตามแถวที่เปลี่ยนจริง (เพิ่ม +1, ลบ -1, แก้ = ลบของเดิม +1 ของใหม่)
--      แต่ละแถวจึงถูกนับครั้งเดียวเสมอ ไม่ว่า trigger ไหนทำงานก่อน
--      ราคาจ่ายเก็บ cost_n (จำนวนเที่ยวที่มีราคา) คู่กัน เพื่อให้ cost_sum เป็น null เมื่อไม่มีราคาเลย
--      เหมือนผลของ sum() เดิมทุกประการ
--   ข) วันที่ล่าสุด: เพิ่ม = greatest(), ลบ/แก้ = หาค่าสูงสุดใหม่ (ทั้งคู่ทำซ้ำได้ผลเท่าเดิม ไม่นับซ้ำ)
--   ค) ลบงานทั้งชุด (ลบ jobs → job_assignments ถูกลบตาม) ตอนนั้นแถว jobs หายไปแล้ว ไม่รู้ว่าเที่ยว
--      อยู่กลุ่มไหน → นับใหม่จากตารางเฉพาะคนขับนั้น (คำสั่งนี้ไม่มีการเพิ่มเที่ยวปนอยู่ จึงไม่นับซ้ำ)
--   ง) ทุก trigger ล็อกแถว drivers ที่เกี่ยว (เรียงตาม id กัน deadlock) ก่อนอ่าน/คำนวณ แล้วคำนวณ
--      ในคำสั่งถัดไปซึ่งเห็นข้อมูลล่าสุดที่ commit แล้ว → ผู้ใช้หลายคนพร้อมกันก็ไม่คลาด
--      ตอนผูก/แก้/ลบคนขับ ล็อกแถว jobs แบบ share ก่อนอ่านข้อมูลเที่ยว → แก้ราคา/ลูกค้าของเที่ยวพร้อมกัน
--      ก็ไม่คลาด  ลำดับล็อกเดียวทั้งระบบ: jobs → drivers (รวดเดียว เรียง id)
--   จ) trigger รายแถว job_assignments_sync_dates (0001, first/last_job_date) รวมเข้า trigger ใหม่
--      ผลเหมือนเดิม แต่ไม่ล็อก drivers สลับลำดับอีก และนำเข้าเร็วขึ้น (อัปเดต พขร. ครั้งเดียวต่อชุด)
--
-- หน้าเว็บ/view/search_drivers ไม่ต้องแก้ (คอลัมน์เดิมทุกตัว เพิ่มแค่ cost_n ในตารางสรุป)
-- ท้ายไฟล์นับใหม่จากของจริงทั้งหมดอีกรอบ และแสดงผลตรวจ — ทุกค่าต้องเป็น 0
-- ทั้งไฟล์อยู่ใน transaction เดียว: ล้มตรงไหน ทุกอย่างยกเลิก กลับเป็นแบบ 0043 เหมือนเดิม
-- (เดิมชื่อ 0044_exact_driver_summaries — เปลี่ยนเลขเพราะชนกับ 0044_line_switchers; รันบน production แล้ว 2026-11-25)

begin;

-- 1) cost_n ------------------------------------------------------------------
alter table driver_job_combos add column if not exists cost_n integer not null default 0;

-- 2) แถวที่เปลี่ยน: (คนขับ, กลุ่มเที่ยว, ราคา, +1/-1) ------------------------------------
do $$ begin
  if not exists (select 1 from pg_type where typname = 'driver_job_delta') then
    create type driver_job_delta as (
      driver_id uuid, customer_id uuid, vehicle_type_id uuid, vehicle_id uuid,
      route_raw text, cost numeric, sign integer);
  end if;
end $$;

-- 3) ล็อกแถวคนขับตามลำดับ id (ทุก trigger ใช้ลำดับเดียวกัน → ไม่ deadlock กันเอง) -------------
create or replace function fn_lock_drivers(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from drivers where id = any(p_ids) order by id for update;
end $$;

-- ล็อกแถว jobs แบบ share ก่อนอ่านข้อมูลเที่ยว (ลูกค้า/ราคา/วันที่) ตอนผูก/แก้/ลบคนขับ
-- → คนที่แก้ข้อมูลเที่ยวเดียวกันพร้อมกันต้องรอกัน แล้วฝั่งที่ทำทีหลังจะเห็นค่าล่าสุดเสมอ
-- ลำดับล็อกทั่วทั้งระบบ: jobs ก่อน แล้วค่อย drivers (ตรงกับการแก้ jobs ที่ล็อกแถว jobs ตั้งแต่ตัวคำสั่ง)
create or replace function fn_lock_jobs_shared(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from jobs where id = any(p_ids) order by id for share;
end $$;

-- 4) บวก/ลบ จำนวนเที่ยว + ตารางสรุปกลุ่ม ------------------------------------------------
create or replace function fn_apply_driver_job_deltas(p driver_job_delta[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := array(select distinct x.driver_id from unnest(p) x where x.driver_id is not null);
begin
  if cardinality(v_ids) = 0 then return; end if;
  perform fn_lock_drivers(v_ids);

  update drivers d
     set job_count = d.job_count + s.n
    from (select x.driver_id, sum(x.sign)::integer as n
            from unnest(p) x group by x.driver_id having sum(x.sign) <> 0) s
   where d.id = s.driver_id;

  insert into driver_job_combos as k
    (driver_id, business_line, customer_id, vehicle_type_id, vehicle_id, route_raw, jobs, cost_sum, cost_n)
  select x.driver_id, d.business_line, x.customer_id, x.vehicle_type_id, x.vehicle_id, x.route_raw,
         sum(x.sign)::integer,
         sum(x.sign * x.cost),
         sum(case when x.cost is not null then x.sign else 0 end)::integer
    from unnest(p) x
    join drivers d on d.id = x.driver_id
   group by x.driver_id, d.business_line, x.customer_id, x.vehicle_type_id, x.vehicle_id, x.route_raw
  having sum(x.sign) <> 0
      or sum(case when x.cost is not null then x.sign else 0 end) <> 0
      or coalesce(sum(x.sign * x.cost), 0) <> 0
  on conflict on constraint driver_job_combos_key do update
     set jobs     = k.jobs + excluded.jobs,
         cost_n   = k.cost_n + excluded.cost_n,
         cost_sum = case when k.cost_n + excluded.cost_n = 0 then null
                         else coalesce(k.cost_sum, 0) + coalesce(excluded.cost_sum, 0) end;

  delete from driver_job_combos where driver_id = any(v_ids) and jobs <= 0;
end $$;

-- 5) วันที่วิ่งล่าสุด: หาค่าสูงสุดใหม่ (หลังล็อก → คำสั่งนี้เห็นข้อมูลล่าสุด) ----------------------
create or replace function fn_recompute_driver_last_date(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if cardinality(p_ids) = 0 then return; end if;
  perform fn_lock_drivers(p_ids);
  update drivers d
     set job_last_date = s.last_date
    from (select x.id,
                 (select max(j.job_date)
                    from job_assignments a join jobs j on j.id = a.job_id
                   where a.driver_id = x.id) as last_date
            from unnest(p_ids) as x(id)) s
   where d.id = s.id
     and d.job_last_date is distinct from s.last_date;
end $$;

-- 6) นับใหม่ทั้งหมดจากของจริงสำหรับคนขับชุดหนึ่ง (ใช้ตอนลบงานทั้งชุด และงานซ่อมบำรุง) ------------
create or replace function fn_refresh_driver_job_summary(p_driver_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if cardinality(p_driver_ids) = 0 then return; end if;
  perform fn_lock_drivers(p_driver_ids);
  update drivers d
     set job_count     = coalesce(s.n, 0),
         job_last_date = s.last_date
    from (select x.id, agg.n, agg.last_date
            from unnest(p_driver_ids) as x(id)
            left join lateral (
              select count(a.id) as n, max(j.job_date) as last_date
                from job_assignments a
                left join jobs j on j.id = a.job_id
               where a.driver_id = x.id
            ) agg on true) s
   where d.id = s.id
     and (d.job_count is distinct from coalesce(s.n, 0)
          or d.job_last_date is distinct from s.last_date);
end $$;

create or replace function fn_refresh_driver_job_combos(p_driver_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if cardinality(p_driver_ids) = 0 then return; end if;
  perform fn_lock_drivers(p_driver_ids);
  delete from driver_job_combos where driver_id = any(p_driver_ids);
  insert into driver_job_combos
    (driver_id, business_line, customer_id, vehicle_type_id, vehicle_id, route_raw, jobs, cost_sum, cost_n)
  select a.driver_id, d.business_line, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw,
         count(*), sum(j.cost), count(j.cost)
    from job_assignments a
    join jobs j    on j.id = a.job_id
    join drivers d on d.id = a.driver_id
   where a.driver_id = any(p_driver_ids)
   group by a.driver_id, d.business_line, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw;
end $$;

-- 7) trigger บน job_assignments ----------------------------------------------------
create or replace function fn_asg_summary_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform fn_lock_jobs_shared(array(select distinct job_id from new_rows));
  perform fn_lock_drivers(array(select distinct driver_id from new_rows));

  perform fn_apply_driver_job_deltas(array(
    select row(n.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw, j.cost, 1)::driver_job_delta
      from new_rows n join jobs j on j.id = n.job_id));

  -- วันที่: job_last_date (0042) + first/last_job_date เดิม (แทน trigger รายแถว job_assignments_sync_dates
  -- ของ 0001 ซึ่งล็อก drivers ทีละแถวก่อนขั้นบนและทำให้ลำดับล็อกสลับได้ — ผลลัพธ์เหมือนเดิมทุกประการ)
  -- least()/greatest() ทำซ้ำได้ผลเท่าเดิม
  update drivers d
     set job_last_date  = case when s.last_date is not null
                                and (d.job_last_date is null or s.last_date > d.job_last_date)
                               then s.last_date else d.job_last_date end,
         first_job_date = least(coalesce(d.first_job_date, s.first_date), s.first_date),
         last_job_date  = greatest(coalesce(d.last_job_date, s.last_date), s.last_date)
    from (select n.driver_id, min(j.job_date) as first_date, max(j.job_date) as last_date
            from new_rows n join jobs j on j.id = n.job_id
           group by n.driver_id) s
   where d.id = s.driver_id;
  return null;
end $$;

create or replace function fn_asg_summary_after_delete() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_gone uuid[];
begin
  -- แถว jobs ที่ถูกลบไปแล้ว (ลบทั้งชุด) ไม่มีให้ล็อก — ข้ามไปเอง
  perform fn_lock_jobs_shared(array(select distinct job_id from old_rows));
  perform fn_lock_drivers(array(select distinct driver_id from old_rows));

  -- เที่ยวที่แถว jobs ยังอยู่ (ลบ job_assignments ตรง ๆ) → ลบออกทีละแถว
  perform fn_apply_driver_job_deltas(array(
    select row(o.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw, j.cost, -1)::driver_job_delta
      from old_rows o join jobs j on j.id = o.job_id));

  -- เที่ยวที่แถว jobs ถูกลบไปแล้ว (ลบงานทั้งชุด) → ไม่รู้กลุ่มเดิม นับใหม่จากของจริง
  -- ทำหลังขั้นบน ค่าที่ได้จึงเป็นค่าจริงเสมอ
  v_gone := array(select distinct o.driver_id from old_rows o
                   where not exists (select 1 from jobs j where j.id = o.job_id));
  perform fn_refresh_driver_job_summary(v_gone);
  perform fn_refresh_driver_job_combos(v_gone);

  perform fn_recompute_driver_last_date(array(
    select distinct o.driver_id from old_rows o where o.driver_id <> all(v_gone)));
  return null;
end $$;

create or replace function fn_asg_summary_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform fn_lock_jobs_shared(array(select job_id from old_rows union select job_id from new_rows));
  perform fn_lock_drivers(array(select driver_id from old_rows union select driver_id from new_rows));

  -- แถวที่ไม่ได้เปลี่ยนคนขับ/เที่ยว (เช่นแก้ outcome) หักล้างกันเป็น 0 และถูกข้าม
  perform fn_apply_driver_job_deltas(array(
    select row(o.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw, j.cost, -1)::driver_job_delta
      from old_rows o join jobs j on j.id = o.job_id
    union all
    select row(n.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw, j.cost, 1)::driver_job_delta
      from new_rows n join jobs j on j.id = n.job_id));

  perform fn_recompute_driver_last_date(array(
    select o.driver_id from old_rows o
      left join new_rows n on n.id = o.id
     where n.id is null or (n.driver_id, n.job_id) is distinct from (o.driver_id, o.job_id)
    union
    select n.driver_id from new_rows n
      left join old_rows o on o.id = n.id
     where o.id is null or (n.driver_id, n.job_id) is distinct from (o.driver_id, o.job_id)));
  return null;
end $$;

-- 8) trigger บน jobs (แก้ลูกค้า/ประเภทรถ/ทะเบียน/เส้นทาง/ราคาจ่าย/วันที่) -------------------------
create or replace function fn_jobs_summary_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- แถว jobs ถูกล็อกโดยตัวคำสั่ง update แล้ว → ล็อกคนขับทุกคนของเที่ยวเหล่านี้รวดเดียว (เรียง id)
  -- ก่อน helper ใด ๆ กันการล็อกสลับลำดับระหว่างขั้นราคากับขั้นวันที่
  perform fn_lock_drivers(array(
    select distinct a.driver_id from new_rows n join job_assignments a on a.job_id = n.id));

  perform fn_apply_driver_job_deltas(array(
    select row(a.driver_id, o.customer_id, o.vehicle_type_id, o.vehicle_id, o.route_raw, o.cost, -1)::driver_job_delta
      from old_rows o
      join new_rows n on n.id = o.id
      join job_assignments a on a.job_id = o.id
     where (n.customer_id, n.vehicle_type_id, n.vehicle_id, n.route_raw, n.cost)
           is distinct from (o.customer_id, o.vehicle_type_id, o.vehicle_id, o.route_raw, o.cost)
    union all
    select row(a.driver_id, n.customer_id, n.vehicle_type_id, n.vehicle_id, n.route_raw, n.cost, 1)::driver_job_delta
      from new_rows n
      join old_rows o on o.id = n.id
      join job_assignments a on a.job_id = n.id
     where (n.customer_id, n.vehicle_type_id, n.vehicle_id, n.route_raw, n.cost)
           is distinct from (o.customer_id, o.vehicle_type_id, o.vehicle_id, o.route_raw, o.cost)));

  perform fn_recompute_driver_last_date(array(
    select distinct a.driver_id
      from new_rows n
      join old_rows o on o.id = n.id
      join job_assignments a on a.job_id = n.id
     where n.job_date is distinct from o.job_date));
  return null;
end $$;

revoke execute on function fn_lock_drivers(uuid[])                          from public, anon, authenticated;
revoke execute on function fn_lock_jobs_shared(uuid[])                      from public, anon, authenticated;
revoke execute on function fn_apply_driver_job_deltas(driver_job_delta[])   from public, anon, authenticated;
revoke execute on function fn_recompute_driver_last_date(uuid[])            from public, anon, authenticated;
revoke execute on function fn_refresh_driver_job_summary(uuid[])            from public, anon, authenticated;
revoke execute on function fn_refresh_driver_job_combos(uuid[])             from public, anon, authenticated;
revoke execute on function fn_asg_summary_after_insert()                    from public, anon, authenticated;
revoke execute on function fn_asg_summary_after_delete()                    from public, anon, authenticated;
revoke execute on function fn_asg_summary_after_update()                    from public, anon, authenticated;
revoke execute on function fn_jobs_summary_after_update()                   from public, anon, authenticated;

-- 9) แทนที่ trigger เดิมของ 0042/0043 (8 ตัว) ด้วยชุดเดียว 4 ตัว ----------------------------
drop trigger if exists job_assignments_summary_ins on job_assignments;
drop trigger if exists job_assignments_summary_del on job_assignments;
drop trigger if exists job_assignments_summary_upd on job_assignments;
drop trigger if exists jobs_summary_date           on jobs;
drop trigger if exists job_assignments_combos_ins  on job_assignments;
drop trigger if exists job_assignments_combos_del  on job_assignments;
drop trigger if exists job_assignments_combos_upd  on job_assignments;
drop trigger if exists jobs_combos_upd             on jobs;
-- trigger รายแถวของ 0001 (first/last_job_date) — งานนี้ย้ายเข้า fn_asg_summary_after_insert แล้ว
drop trigger if exists job_assignments_sync_dates  on job_assignments;

create trigger job_assignments_summary_ins after insert on job_assignments
  referencing new table as new_rows
  for each statement execute function fn_asg_summary_after_insert();

create trigger job_assignments_summary_del after delete on job_assignments
  referencing old table as old_rows
  for each statement execute function fn_asg_summary_after_delete();

create trigger job_assignments_summary_upd after update on job_assignments
  referencing old table as old_rows new table as new_rows
  for each statement execute function fn_asg_summary_after_update();

create trigger jobs_summary_upd after update on jobs
  referencing old table as old_rows new table as new_rows
  for each statement execute function fn_jobs_summary_after_update();

drop function if exists fn_job_summary_after_insert();
drop function if exists fn_job_summary_after_delete();
drop function if exists fn_job_summary_after_update();
drop function if exists fn_job_summary_after_job_date();
drop function if exists fn_combos_after_insert();
drop function if exists fn_combos_after_delete();
drop function if exists fn_combos_after_update();
drop function if exists fn_combos_after_job_update();

-- 10) นับใหม่จากของจริงทั้งหมด (ล้างค่าคลาดถ้ามี + ใส่ cost_n) ---------------------------------
lock table drivers, driver_job_combos in exclusive mode;

update drivers d
   set job_count = coalesce(s.n, 0), job_last_date = s.last_date
  from (select d2.id, agg.n, agg.last_date
          from drivers d2
          left join (select a.driver_id, count(a.id) as n, max(j.job_date) as last_date
                       from job_assignments a
                       left join jobs j on j.id = a.job_id
                      group by a.driver_id) agg on agg.driver_id = d2.id) s
 where d.id = s.id
   and (d.job_count is distinct from coalesce(s.n, 0) or d.job_last_date is distinct from s.last_date);

truncate driver_job_combos;
insert into driver_job_combos
  (driver_id, business_line, customer_id, vehicle_type_id, vehicle_id, route_raw, jobs, cost_sum, cost_n)
select a.driver_id, d.business_line, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw,
       count(*), sum(j.cost), count(j.cost)
  from job_assignments a
  join jobs j    on j.id = a.job_id
  join drivers d on d.id = a.driver_id
 group by a.driver_id, d.business_line, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw;

commit;

-- 11) ผลตรวจ — ทุกคอลัมน์ต้องเป็น 0 ------------------------------------------------------
with truth_d as (
  select d.id, coalesce(count(a.id), 0) as n, max(j.job_date) as last_date
    from drivers d
    left join job_assignments a on a.driver_id = d.id
    left join jobs j on j.id = a.job_id
   group by d.id
), truth_k as (
  select a.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw,
         count(*) as jobs, sum(j.cost) as cost_sum, count(j.cost) as cost_n
    from job_assignments a join jobs j on j.id = a.job_id
   group by a.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw
)
select
  (select count(*) from drivers d join truth_d t on t.id = d.id
    where d.job_count <> t.n or d.job_last_date is distinct from t.last_date) as driver_mismatch,
  (select count(*) from truth_k t
    where not exists (select 1 from driver_job_combos k
                       where k.driver_id = t.driver_id
                         and k.customer_id is not distinct from t.customer_id
                         and k.vehicle_type_id is not distinct from t.vehicle_type_id
                         and k.vehicle_id is not distinct from t.vehicle_id
                         and k.route_raw is not distinct from t.route_raw
                         and k.jobs = t.jobs and k.cost_n = t.cost_n
                         and k.cost_sum is not distinct from t.cost_sum)) as combos_missing,
  (select count(*) from driver_job_combos) - (select count(*) from truth_k) as combos_extra;
