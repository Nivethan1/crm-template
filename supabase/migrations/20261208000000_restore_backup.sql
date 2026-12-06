-- Restore a Website CRM JSON backup (Settings → Data & backup → "Full JSON export") into the cloud database.
--
-- Safety:
--   * All or nothing: runs in one transaction; any bad row rolls the whole restore back.
--   * Only into an EMPTY database (only the settings row may exist; it is replaced by the backup's settings).
--     It never overwrites or merges with existing business records.
--   * SECURITY INVOKER: every insert goes through the normal owner-only RLS policies, so it needs the owner's
--     two-factor (aal2) session, exactly like any other write. owner_id is always set to the caller.
--   * Unknown fields in the file are ignored; missing fields get the column's database default. Every row needs an id.
--   * Not restored: receipt files in storage (download them separately).
-- Safe to run more than once; changes no data.

create or replace function public.restore_backup(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  tables text[] := array['leads','clients','consultations','pricing_records','demos','activities','tasks','events',
    'projects','client_services','domains','quotes','invoices','payments','expenses','generated_content'];
  t text;
  defaults jsonb;
  q text;
  arr jsonb;
  n int;
  counts jsonb := '{}'::jsonb;
  existing bigint;
begin
  if not public.is_owner() then
    raise exception 'Only the owner (signed in with the two-factor code) can restore a backup.';
  end if;
  if p is null or p->>'format' is distinct from 'website-crm-backup' or jsonb_typeof(p->'tables') is distinct from 'object' then
    raise exception 'Not a Website CRM backup file.';
  end if;

  -- The cloud database must be empty (apart from settings).
  foreach t in array tables loop
    execute format('select count(*) from public.%I', t) into existing;
    if existing > 0 then
      raise exception 'The database already has data (% in %). Restore only works into an empty database, so nothing was changed.', existing, t;
    end if;
  end loop;

  -- Validate shapes before writing anything.
  foreach t in array tables || array['settings'] loop
    arr := p->'tables'->t;
    if arr is null or arr = 'null'::jsonb then continue; end if;
    if jsonb_typeof(arr) <> 'array' then raise exception 'Backup table "%" is not a list.', t; end if;
    if exists (select 1 from jsonb_array_elements(arr) e where jsonb_typeof(e) <> 'object' or coalesce(e->>'id', '') = '') then
      raise exception 'Backup table "%" has a row without an id.', t;
    end if;
  end loop;

  foreach t in array array['settings'] || tables loop
    arr := p->'tables'->t;
    if jsonb_typeof(arr) is distinct from 'array' or jsonb_array_length(arr) = 0 then continue; end if;
    -- Settings: one row per owner, so the backup's (first) row replaces the current one.
    if t = 'settings' then
      delete from public.settings where owner_id = auth.uid();
      arr := jsonb_build_array(arr->0);
    end if;

    -- Database defaults for columns the file leaves out (id and owner_id are never defaulted).
    select 'select jsonb_build_object(' || string_agg(format('%L, %s', column_name, column_default), ', ') || ')'
      into q
      from information_schema.columns
      where table_schema = 'public' and table_name = t and column_default is not null and column_name not in ('id', 'owner_id');
    defaults := '{}'::jsonb;
    if q is not null then execute q into defaults; end if;

    -- leads ↔ clients point at each other: insert leads without client_id first, link them after clients exist.
    execute format(
      'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)', t, t)
      using (select jsonb_agg(defaults || (e - 'owner_id' - case when t = 'leads' then 'client_id' else '' end) || jsonb_build_object('owner_id', auth.uid()))
             from jsonb_array_elements(arr) e);
    get diagnostics n = row_count;
    counts := counts || jsonb_build_object(t, n);

    if t = 'clients' then
      update public.leads l set client_id = (e->>'client_id')::uuid
        from jsonb_array_elements(p->'tables'->'leads') e
        where l.id = (e->>'id')::uuid and coalesce(e->>'client_id', '') <> '';
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'restored', counts);
end $$;

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;
