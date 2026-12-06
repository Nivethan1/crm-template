-- Two-factor sign-in is enforced by the database, not only by the app.
-- Once the owner has a verified authenticator (TOTP) factor, a session that has only entered the password
-- (aal1) is no longer treated as the owner, so every owner-only table and storage policy refuses it until the
-- code is entered (aal2). Before any factor is verified, behaviour is unchanged.
-- Safe to run more than once; changes no data.

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_owner where user_id = auth.uid())
    and (
      coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
    );
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;
