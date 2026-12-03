-- 111 — Produce pricing (owner, 2026-12-03): one shared sheet of produce codes and their new prices (Tools › Produce
-- pricing). vendors.manage reads and saves it. ADDITIVE: one new table. Running it twice is harmless.
create table if not exists public.produce_sheet (
  id          int primary key default 1 check (id = 1),
  rows        jsonb not null default '[]'::jsonb,
  updated_by  uuid default auth.uid(),
  updated_at  timestamptz not null default now()
);
alter table public.produce_sheet enable row level security;
revoke all on public.produce_sheet from anon;
grant select, insert, update on public.produce_sheet to authenticated;
drop policy if exists produce_sheet_read on public.produce_sheet;
create policy produce_sheet_read on public.produce_sheet for select to authenticated using (public.has_perm('vendors.manage'));
drop policy if exists produce_sheet_ins on public.produce_sheet;
create policy produce_sheet_ins on public.produce_sheet for insert to authenticated with check (public.has_perm('vendors.manage'));
drop policy if exists produce_sheet_upd on public.produce_sheet;
create policy produce_sheet_upd on public.produce_sheet for update to authenticated using (public.has_perm('vendors.manage')) with check (public.has_perm('vendors.manage'));
