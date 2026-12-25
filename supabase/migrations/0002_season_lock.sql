-- Season lock: allow admin to mark the end of a season so guess entry is
-- locked until reopened.

create table if not exists public.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists "app_settings readable" on public.app_settings;
create policy "app_settings readable" on public.app_settings
  for select to anon, authenticated using (true);

insert into public.app_settings (key, value)
values ('season_ended', 'false')
on conflict (key) do nothing;

create or replace function public.is_season_ended()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select value = 'true' from public.app_settings where key = 'season_ended'), false)
$$;

create or replace function public.submit_guess(p_player text, p_city1 text, p_city2 text, p_city3 text)
returns date language plpgsql volatile security definer set search_path = '' as $$
declare
  v_date date := public.current_round_date();
begin
  if public.is_season_ended() then
    raise exception 'Säsongen är avslutad. Det går inte att gissa just nu.' using errcode = 'P0001';
  end if;
  insert into public.guesses (air_date, player, city1, city2, city3)
  values (v_date, btrim(p_player), btrim(p_city1), btrim(p_city2), btrim(p_city3))
  on conflict (air_date, lower(btrim(player))) do update
    set city1 = excluded.city1, city2 = excluded.city2, city3 = excluded.city3, updated_at = now();
  return v_date;
end $$;

create or replace function public.admin_set_season_ended(p_password text, p_ended boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.admin_ok(p_password) then raise exception 'Fel lösenord' using errcode = '28P01'; end if;
  insert into public.app_settings (key, value, updated_at)
  values ('season_ended', case when p_ended then 'true' else 'false' end, now())
  on conflict (key) do update
    set value = excluded.value, updated_at = now();
  return p_ended;
end $$;
