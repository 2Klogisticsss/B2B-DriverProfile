-- ทดสอบ trigger ตัวเลขสรุป พขร. (0046) บน production ด้วยข้อมูลปลอม — รันใน SQL Editor ได้ทุกเมื่อ
--
-- สร้างลูกค้า/พขร./เที่ยวปลอม (ชื่อขึ้นต้น MOCK-0044) แล้วลองทุกแบบที่เกิดได้จริง หลังแต่ละขั้นเทียบ
-- ตัวเลขสรุปกับการนับจากของจริง จากนั้น "ยกเลิก" ทุกอย่างที่ทำ (ข้อมูลปลอมไม่ถูกบันทึกเลยแม้แต่แถวเดียว)
-- แถวสุดท้ายตรวจซ้ำว่าไม่มีข้อมูลปลอมค้างในฐานข้อมูล
--
-- ผลที่ต้องได้: ทุกแถว result = PASS
-- หมายเหตุ: ระหว่างรัน (~1-3 วิ) แถวปลอมถูกล็อก ไม่กระทบข้อมูลหรือผู้ใช้จริง

create or replace function pg_temp.mock_check(p uuid[]) returns text
language sql as $$
  with td as (
    select d.id, d.job_count, d.job_last_date, count(a.id) as n, max(j.job_date) as ld
      from drivers d
      left join job_assignments a on a.driver_id = d.id
      left join jobs j on j.id = a.job_id
     where d.id = any(p)
     group by d.id),
  tk as (
    select a.driver_id, j.customer_id, j.vehicle_type_id, j.vehicle_id, j.route_raw,
           count(*)::bigint as jobs, sum(j.cost) as cost_sum, count(j.cost)::bigint as cost_n
      from job_assignments a join jobs j on j.id = a.job_id
     where a.driver_id = any(p)
     group by 1, 2, 3, 4, 5),
  kk as (
    select driver_id, customer_id, vehicle_type_id, vehicle_id, route_raw,
           jobs::bigint, cost_sum, cost_n::bigint
      from driver_job_combos where driver_id = any(p))
  select format('driver_mismatch=%s combos_diff=%s | %s',
    (select count(*) from td where job_count <> n or job_last_date is distinct from ld),
    (select count(*) from ((select * from tk except select * from kk)
                           union all (select * from kk except select * from tk)) x),
    (select string_agg(format('%s:%s เที่ยว', right(full_name, 1), job_count), ', ' order by full_name)
       from drivers where id = any(p)))
$$;

create or replace function pg_temp.mock_test_0044()
returns table (step int, scenario text, result text, detail text)
language plpgsql as $$
declare
  d1 uuid := '00440000-0000-4000-8000-0000000000d1';
  d2 uuid := '00440000-0000-4000-8000-0000000000d2';
  d3 uuid := '00440000-0000-4000-8000-0000000000d3';
  c1 uuid := '00440000-0000-4000-8000-0000000000c1';
  c2 uuid := '00440000-0000-4000-8000-0000000000c2';
  ds uuid[];
  names text[] := '{}';
  outs  text[] := '{}';
  v text;
  procedure_step text;
begin
  ds := array[d1, d2, d3];
  begin
    -- ข้อมูลตั้งต้น ------------------------------------------------------------
    insert into customers (id, code, name, business_line)
    values (c1, 'MOCK-0044-C1', 'MOCK-0044 ลูกค้า 1', 'EXPRESS'),
           (c2, 'MOCK-0044-C2', 'MOCK-0044 ลูกค้า 2', 'EXPRESS');
    insert into drivers (id, driver_code, full_name, phone, business_line)
    values (d1, 'MOCK-0044-1', 'MOCK-0044 คนขับ A', '0990440001', 'EXPRESS'),
           (d2, 'MOCK-0044-2', 'MOCK-0044 คนขับ B', '0990440002', 'EXPRESS'),
           (d3, 'MOCK-0044-3', 'MOCK-0044 คนขับ C', '0990440003', 'EXPRESS');
    insert into jobs (id, job_date, segment, customer_id, route_raw, cost, note, row_hash, source)
    select ('00440000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid,
           date '2026-01-01' + g * 10,
           'EXPRESS',
           case when g % 2 = 0 then c1 else c2 end,
           'MOCK-R' || (g % 3),
           case when g % 3 = 0 then null else g * 100 end,
           case when g >= 6 then 'MOCK-0044-ชุดที่ลบ' else 'MOCK-0044' end,
           'mock-0044-' || g,
           'manual'
      from generate_series(1, 9) g;

    -- 1
    procedure_step := 'เพิ่มเที่ยวปกติ (ราคา null ปน)';
    insert into job_assignments (id, job_id, driver_id)
    values ('00440000-0000-4000-8000-000000000201', '00440000-0000-4000-8000-000000000101', d1),
           ('00440000-0000-4000-8000-000000000202', '00440000-0000-4000-8000-000000000102', d1),
           ('00440000-0000-4000-8000-000000000203', '00440000-0000-4000-8000-000000000103', d2),
           ('00440000-0000-4000-8000-000000000204', '00440000-0000-4000-8000-000000000104', d3),
           ('00440000-0000-4000-8000-000000000206', '00440000-0000-4000-8000-000000000106', d2),
           ('00440000-0000-4000-8000-000000000207', '00440000-0000-4000-8000-000000000107', d3);
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 2
    procedure_step := 'upsert: แก้แถวเดิม + เพิ่มแถวใหม่ คนขับเดียวกัน (บั๊กเดิม)';
    insert into job_assignments (id, job_id, driver_id)
    values ('00440000-0000-4000-8000-000000000290', '00440000-0000-4000-8000-000000000101', d1),
           ('00440000-0000-4000-8000-000000000205', '00440000-0000-4000-8000-000000000105', d1)
    on conflict (job_id, driver_id) do update set outcome = 'incident';
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 3
    procedure_step := 'ย้ายเที่ยวข้ามคนขับ (รวม พขร.)';
    update job_assignments set driver_id = d2 where driver_id = d3;
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 4
    procedure_step := 'แก้ outcome อย่างเดียว';
    update job_assignments set outcome = 'no_show' where id = '00440000-0000-4000-8000-000000000203';
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 5
    procedure_step := 'แก้ลูกค้า/ราคาของเที่ยว (null ↔ มีค่า)';
    update jobs set customer_id = c2, cost = case when cost is null then 55 else null end
     where id in ('00440000-0000-4000-8000-000000000101', '00440000-0000-4000-8000-000000000103');
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 6
    procedure_step := 'แก้วันที่เที่ยว (วันที่ล่าสุดถอยหลัง)';
    update jobs set job_date = date '2025-06-01' where id = '00440000-0000-4000-8000-000000000105';
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 7
    procedure_step := 'MERGE: เพิ่ม + แก้ + ลบในคำสั่งเดียว';
    merge into job_assignments t
    using (values ('00440000-0000-4000-8000-000000000208'::uuid, '00440000-0000-4000-8000-000000000108'::uuid, d1, 'ins'),
                  ('00440000-0000-4000-8000-000000000205'::uuid, '00440000-0000-4000-8000-000000000105'::uuid, d1, 'upd'),
                  ('00440000-0000-4000-8000-000000000203'::uuid, '00440000-0000-4000-8000-000000000103'::uuid, d2, 'del'))
          s(id, job_id, driver_id, op)
       on t.id = s.id
     when matched and s.op = 'del' then delete
     when matched then update set driver_id = d3
     when not matched then insert (id, job_id, driver_id) values (s.id, s.job_id, s.driver_id);
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 8
    procedure_step := 'ลบเที่ยวตรง ๆ';
    delete from job_assignments where id = '00440000-0000-4000-8000-000000000201';
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 9
    procedure_step := 'ลบงานทั้งชุด (เหมือนกดลบไฟล์ที่อัปโหลด)';
    delete from jobs where note = 'MOCK-0044-ชุดที่ลบ';
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 10
    procedure_step := 'เพิ่มเที่ยวใหม่หลังลบ';
    insert into jobs (id, job_date, segment, customer_id, route_raw, cost, note, row_hash, source)
    values ('00440000-0000-4000-8000-000000000199', date '2026-12-31', 'EXPRESS', c1, 'MOCK-R9', 999,
            'MOCK-0044', 'mock-0044-99', 'manual');
    insert into job_assignments (id, job_id, driver_id)
    values ('00440000-0000-4000-8000-000000000299', '00440000-0000-4000-8000-000000000199', d3);
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    -- 11
    procedure_step := 'ลบเที่ยวทั้งหมดของคนขับ';
    delete from job_assignments where driver_id = d3;
    names := array_append(names, procedure_step); outs := array_append(outs, pg_temp.mock_check(ds));

    raise exception using errcode = 'P0044', message = 'mock-0044-rollback';
  exception
    when sqlstate 'P0044' then null;          -- ยกเลิกข้อมูลปลอมทั้งหมดตามตั้งใจ
    when others then
      names := array_append(names, coalesce(procedure_step, 'สร้างข้อมูลตั้งต้น'));
      outs  := array_append(outs, ('ERROR: ' || sqlerrm));
  end;

  -- ตรวจหลังยกเลิก: ต้องไม่มีอะไรค้าง
  select format('ข้อมูลปลอมค้าง: drivers=%s jobs=%s customers=%s combos=%s',
                (select count(*) from drivers where id = any(ds)),
                (select count(*) from jobs where row_hash like 'mock-0044-%'),
                (select count(*) from customers where id in (c1, c2)),
                (select count(*) from driver_job_combos where driver_id = any(ds)))
    into v;
  names := array_append(names, 'ลบข้อมูลปลอมทิ้งหมดแล้ว'); outs := array_append(outs, v);

  return query
  select i::int,
         names[i],
         case
           when outs[i] like 'ERROR:%' then 'FAIL'
           when names[i] = 'ลบข้อมูลปลอมทิ้งหมดแล้ว' then
             case when outs[i] = 'ข้อมูลปลอมค้าง: drivers=0 jobs=0 customers=0 combos=0' then 'PASS' else 'FAIL' end
           when outs[i] like 'driver_mismatch=0 combos_diff=0 |%' then 'PASS'
           else 'FAIL'
         end,
         outs[i]
    from generate_subscripts(names, 1) i
   order by i;
end $$;

select * from pg_temp.mock_test_0044();
