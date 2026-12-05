-- Pedido de localização por link (para quem não tem conta).
--
-- Quem tem conta gera um link e manda para alguém. A pessoa abre, vê QUEM pediu,
-- O QUE será enviado e ATÉ QUANDO, e só então autoriza o navegador. A posição
-- vai só para quem pediu, enquanto a página estiver aberta, até ela tocar em
-- "Parar" ou o link vencer (máx. 24 h). Guarda só a última posição, sem histórico.

create table if not exists public.location_requests (
  id text primary key check (char_length(id) >= 32),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  requester_name text not null default '',
  label text not null default '' check (char_length(label) <= 40),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responder_name text check (char_length(responder_name) <= 40),
  consented_at timestamptz,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy real,
  updated_at timestamptz,
  stopped_at timestamptz,
  constraint location_requests_max_24h check (expires_at > created_at and expires_at <= created_at + interval '24 hours')
);
create index if not exists location_requests_owner_idx on public.location_requests (owner_id, created_at desc);

alter table public.location_requests enable row level security;
drop policy if exists "pedidos: dono lê" on public.location_requests;
create policy "pedidos: dono lê" on public.location_requests
  for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "pedidos: dono apaga" on public.location_requests;
create policy "pedidos: dono apaga" on public.location_requests
  for delete to authenticated using (owner_id = (select auth.uid()));
-- Criar e responder só pelas funções abaixo.
revoke insert, update on public.location_requests from anon, authenticated;
revoke all on public.location_requests from anon;

-- Cria o pedido (1 a 24 h). Devolve o código do link.
create or replace function public.create_location_request(p_label text, p_hours integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_id text;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_hours is null or p_hours not between 1 and 24 then raise exception 'invalid_hours' using errcode = '22023'; end if;
  if (select count(*) from public.location_requests r where r.owner_id = v_uid and r.expires_at > now()) >= 10 then
    raise exception 'too_many_requests' using errcode = '54000';
  end if;
  select name into v_name from public.profiles where id = v_uid;
  v_id := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.location_requests (id, owner_id, requester_name, label, created_at, expires_at)
  values (v_id, v_uid, coalesce(v_name, ''), left(coalesce(trim(p_label), ''), 40), now(), now() + make_interval(hours => p_hours));
  return v_id;
end;
$$;

-- Página pública: só o necessário para a pessoa decidir (sem posição, sem ids
-- e sem o apelido "Para quem?", que é anotação privada de quem pediu).
create or replace function public.get_location_request(p_token text)
returns table (requester_name text, expires_at timestamptz, stopped boolean, responder_name text, sharing boolean)
language sql
stable
security definer
set search_path = public
as $$
  select r.requester_name, r.expires_at, r.stopped_at is not null, r.responder_name,
         r.consented_at is not null and r.stopped_at is null
  from public.location_requests r
  where r.id = p_token and r.created_at <= now() and now() < r.expires_at;
$$;

-- A pessoa autorizou: grava a posição (no máximo a cada 5 s).
create or replace function public.submit_location_request(
  p_token text,
  p_name text,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.location_requests;
begin
  select * into v_r from public.location_requests r
  where r.id = p_token and r.created_at <= now() and now() < r.expires_at
  for update;
  if not found then raise exception 'invalid_or_expired' using errcode = '28000'; end if;
  if v_r.stopped_at is not null then return 'parado'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_position' using errcode = '22023';
  end if;
  if v_r.updated_at is not null and v_r.updated_at > now() - interval '5 seconds' then
    return 'ignorado';
  end if;
  update public.location_requests set
    responder_name = coalesce(nullif(left(trim(coalesce(p_name, '')), 40), ''), responder_name),
    consented_at = coalesce(consented_at, now()),
    lat = p_lat,
    lng = p_lng,
    accuracy = case when p_accuracy is null or p_accuracy < 0 or p_accuracy > 100000 then null else p_accuracy end,
    updated_at = now()
  where id = v_r.id;
  return 'ok';
end;
$$;

-- A pessoa tocou em "Parar": nenhuma posição nova é aceita depois disso.
create or replace function public.stop_location_request(p_token text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.location_requests set stopped_at = coalesce(stopped_at, now())
  where id = p_token and now() < expires_at;
$$;

revoke all on function public.create_location_request(text, integer) from public, anon;
revoke all on function public.get_location_request(text) from public;
revoke all on function public.submit_location_request(text, text, double precision, double precision, double precision) from public;
revoke all on function public.stop_location_request(text) from public;
grant execute on function public.create_location_request(text, integer) to authenticated;
grant execute on function public.get_location_request(text) to anon, authenticated;
grant execute on function public.submit_location_request(text, text, double precision, double precision, double precision) to anon, authenticated;
grant execute on function public.stop_location_request(text) to anon, authenticated;

-- Tempo real para o dono acompanhar a posição.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'location_requests') then
    alter publication supabase_realtime add table public.location_requests;
  end if;
end $$;

-- Limpeza: pedidos vencidos há mais de 7 dias somem (só se o pg_cron existir).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('familia-segura-pedidos-limpeza', '17 3 * * *',
      $c$ delete from public.location_requests where expires_at < now() - interval '7 days' $c$);
  end if;
end $$;
