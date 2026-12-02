-- 109 — Delivery: open a past day for editing (owner, 2026-11-28).
-- Until now the delivery team (delivery.orders) could only create / edit / delete orders dated today (Beirut).
-- A manager (delivery.manage, admin included) can now open one day for editing with a button on the Orders
-- page, and lock it again. While a day is open, delivery.orders users may create, edit and delete that day's
-- orders, exactly as they do today's. delivery.manage keeps editing everything; delivery.settle (paid only)
-- is unchanged. ADDITIVE: one new table; dt_orders_guard (014) and dt_orders_delete_guard (022) are
-- redefined with "today" replaced by "today or an open day". Running it twice is harmless.

create table if not exists public.dt_open_days (
  day        date primary key,
  opened_by  uuid default auth.uid(),
  opened_at  timestamptz not null default now()
);
alter table public.dt_open_days enable row level security;
revoke all on public.dt_open_days from anon;
grant select, insert, delete on public.dt_open_days to authenticated;

drop policy if exists dt_open_days_read on public.dt_open_days;
create policy dt_open_days_read on public.dt_open_days for select to authenticated
  using (public.has_perm('delivery.orders', 'delivery.manage', 'delivery.settle'));
drop policy if exists dt_open_days_open on public.dt_open_days;
create policy dt_open_days_open on public.dt_open_days for insert to authenticated
  with check (public.has_perm('delivery.manage'));
drop policy if exists dt_open_days_lock on public.dt_open_days;
create policy dt_open_days_lock on public.dt_open_days for delete to authenticated
  using (public.has_perm('delivery.manage'));

-- today (Beirut) or a day a manager opened
create or replace function public.dt_day_editable(d date) returns boolean
language sql stable security definer set search_path = public as $$
  select d = public.beirut_today() or exists (select 1 from public.dt_open_days o where o.day = d)
$$;
revoke execute on function public.dt_day_editable(date) from public, anon;
grant execute on function public.dt_day_editable(date) to authenticated;

-- 014's rule, with "dated today" -> "dated today or on an open day"
create or replace function public.dt_orders_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- upsert on an existing id: BEFORE INSERT fires before the conflict; the UPDATE branch decides.
    if exists (select 1 from public.dt_orders o where o.id = new.id) then
      return new;
    end if;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if public.has_perm('delivery.manage') then return new; end if;
    if public.has_perm('delivery.orders') and public.dt_day_editable(new.order_date) then return new; end if;
    raise exception 'Only orders dated today (%) or on a day opened for editing can be created', public.beirut_today()
      using errcode = '42501';
  end if;

  -- UPDATE
  new.created_by := old.created_by;
  new.updated_by := auth.uid();
  if public.has_perm('delivery.manage') then return new; end if;
  if public.has_perm('delivery.orders') and public.dt_day_editable(old.order_date)
     and public.dt_day_editable(new.order_date) then
    return new;
  end if;
  if public.has_perm('delivery.settle')
     and (to_jsonb(new) - 'paid' - 'paid_at' - 'updated_by')
       = (to_jsonb(old) - 'paid' - 'paid_at' - 'updated_by') then
    return new;
  end if;
  raise exception 'Only the paid status can be changed on this order'
    using errcode = '42501';
end $$;

-- 022's rule, the same way
create or replace function public.dt_orders_delete_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return old; end if;
  if public.has_perm('delivery.manage') then return old; end if;
  if public.has_perm('delivery.orders') and public.dt_day_editable(old.order_date) then return old; end if;
  raise exception 'Only orders dated today (%) or on a day opened for editing can be deleted', public.beirut_today()
    using errcode = '42501';
end $$;

-- live: an opened / locked day shows on the other computers at once
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'dt_open_days') then
    alter publication supabase_realtime add table public.dt_open_days;
  end if;
end $$;
