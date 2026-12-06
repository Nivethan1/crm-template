-- Live security probe — paste into the Supabase SQL Editor and click Run.
-- Needs no test user or password. It:
--   1. inserts one temporary lead owned by the registered owner,
--   2. acts as a random signed-in NON-owner (no row in app_owner): every table must show 0 rows and refuse inserts,
--      and file storage must refuse uploads,
--   3. acts as the OWNER: must see that lead and be able to write,
--   4. ends with an error on purpose, which ROLLS BACK every change. Expect "failures: 0" in the error text.
do $probe$
declare
  owner_uid uuid := (select user_id from public.app_owner);
  other_uid uuid := gen_random_uuid();
  t text; n int; r text := ''; fails int := 0;
begin
  if owner_uid is null then raise exception 'No owner registered in public.app_owner yet (see docs/INSTALLATION.md).'; end if;
  insert into public.leads (owner_id, business_name) values (owner_uid, 'RLS probe (rolled back)');
  execute 'set local role authenticated';

  perform set_config('request.jwt.claims', json_build_object('sub', other_uid, 'role', 'authenticated')::text, true);
  r := r || 'NONOWNER is_owner=' || public.is_owner()::text || E'\n';
  if public.is_owner() then fails := fails + 1; end if;
  foreach t in array array['app_owner','settings','clients','leads','activities','tasks','events','consultations','demos',
    'pricing_records','projects','client_services','domains','quotes','invoices','payments','expenses','generated_content','integration_secrets'] loop
    begin execute format('select count(*) from public.%I', t) into n;
      r := r || t || ' read=' || n; if n > 0 then fails := fails + 1; end if;
    exception when others then r := r || t || ' read=denied(' || sqlstate || ')'; end;
    begin execute format('insert into public.%I default values', t);
      r := r || ' insert=ACCEPTED'; fails := fails + 1;
    exception when others then r := r || ' insert=refused(' || sqlstate || ')'; end;
    r := r || E'\n';
  end loop;
  begin
    insert into storage.objects (bucket_id, name) values ('private-files', other_uid::text || '/probe.txt');
    r := r || 'storage insert=ACCEPTED'; fails := fails + 1;
  exception when others then r := r || 'storage insert=refused(' || sqlstate || ')'; end;
  r := r || E'\n';

  perform set_config('request.jwt.claims', json_build_object('sub', owner_uid, 'role', 'authenticated')::text, true);
  select count(*) into n from public.leads where business_name = 'RLS probe (rolled back)';
  r := r || 'OWNER is_owner=' || public.is_owner()::text || ' probe_lead_visible=' || n;
  if not public.is_owner() or n <> 1 then fails := fails + 1; end if;
  begin insert into public.leads (business_name) values ('owner write probe (rolled back)'); r := r || ' owner_insert=OK';
  exception when others then r := r || ' owner_insert=FAILED(' || sqlstate || ' ' || sqlerrm || ')'; fails := fails + 1; end;

  raise exception E'PROBE RESULT (all changes rolled back) -- failures: %\n%', fails, r;
end
$probe$;
