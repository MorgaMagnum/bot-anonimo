-- Chat di gruppo anonima. Da eseguire nell'SQL Editor di Supabase (si può rieseguire).
--
-- REGOLA DI ANONIMATO: l'invio di un messaggio non deve scrivere nulla che riguardi
-- chi lo invia. Niente autore, "ultimo accesso" o contatori personali: anche in tabelle
-- separate, l'ID di transazione (xmin) ricollegherebbe il messaggio alla persona.

begin;

create table if not exists public.participants (
  id bigint generated always as identity primary key,
  name text not null unique check (char_length(btrim(name)) between 1 and 80),
  token_hash bytea not null unique
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  body text not null check (char_length(body) between 1 and 1000),
  -- Solo l'ora: un orario preciso aiuterebbe a risalire a chi era collegato.
  sent_hour timestamptz not null default date_trunc('hour', now())
);

create index if not exists messages_sent_hour_idx on public.messages (sent_hour);

-- Un pacco per destinatario. Chi lo ha spedito non viene registrato e il numero di
-- tracking resta sul suo dispositivo: la località di partenza potrebbe tradirlo.
create table if not exists public.deliveries (
  recipient_id bigint primary key references public.participants (id) on delete cascade,
  received_hour timestamptz
);

-- Nessuna policy: dal browser le tabelle non sono raggiungibili.
alter table public.participants enable row level security;
alter table public.messages enable row level security;
alter table public.deliveries enable row level security;
revoke all on public.participants, public.messages, public.deliveries from public, anon, authenticated;

create or replace function public.participant_id(p_token text)
returns bigint
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select p.id into v_id from public.participants p
  where p.token_hash = sha256(convert_to(p_token, 'UTF8'));
  if v_id is null then
    raise exception 'invalid_token';
  end if;
  return v_id;
end;
$$;

create or replace function public.send_message(p_token text, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text := btrim(p_text);
begin
  perform public.participant_id(p_token);

  if v_text is null or char_length(v_text) not between 1 and 1000 then
    raise exception 'invalid_length';
  end if;

  -- Un invio alla volta: il limite è esatto e gli id diventano visibili in ordine,
  -- quindi chi legge "dopo l'id N" non salta messaggi.
  perform pg_advisory_xact_lock(20261224);

  -- Limite dell'intera stanza: uno personale richiederebbe di tracciare chi scrive.
  if (select count(*) from public.messages m
      where m.sent_hour = date_trunc('hour', now())) >= 200 then
    raise exception 'rate_limited';
  end if;

  insert into public.messages (body) values (v_text);
end;
$$;

create or replace function public.get_messages(
  p_token text,
  p_after bigint default null,
  p_before bigint default null
)
returns table (id bigint, body text, sent_hour timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.participant_id(p_token);

  if p_after is not null then
    return query
      select m.id, m.body, m.sent_hour from public.messages m
      where m.id > p_after order by m.id limit 100;
    return;
  end if;

  return query
    select page.* from (
      select m.id, m.body, m.sent_hour from public.messages m
      where p_before is null or m.id < p_before
      order by m.id desc limit 100
    ) page
    order by page.id;
end;
$$;

-- "Ho spedito un pacco per X". Ripeterlo non cambia nulla.
create or replace function public.register_shipment(p_token text, p_recipient_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.participant_id(p_token);
  if not exists (select 1 from public.participants p where p.id = p_recipient_id) then
    raise exception 'invalid_recipient';
  end if;
  insert into public.deliveries (recipient_id) values (p_recipient_id)
  on conflict (recipient_id) do nothing;
end;
$$;

-- "Ho ricevuto il pacco": ognuno può confermare solo il proprio.
create or replace function public.confirm_received(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.deliveries as d (recipient_id, received_hour)
  values (public.participant_id(p_token), date_trunc('hour', now()))
  on conflict (recipient_id) do update set received_hour = excluded.received_hour
  where d.received_hour is null;
end;
$$;

create or replace function public.get_deliveries(p_token text)
returns table (id bigint, name text, is_me boolean, status text, received_hour timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me bigint := public.participant_id(p_token);
begin
  return query
    select p.id, p.name, p.id = v_me,
      case when d.recipient_id is null then 'waiting'
           when d.received_hour is null then 'shipped'
           else 'received' end,
      d.received_hour
    from public.participants p
    left join public.deliveries d on d.recipient_id = p.id
    order by p.name;
end;
$$;

-- Solo per l'organizzatore, dall'SQL Editor. I link compaiono una volta sola.
create or replace function public.create_invites(p_names text[], p_site_url text)
returns table (participant text, link text)
language plpgsql
set search_path = ''
as $$
declare
  v_name text;
  v_token text;
begin
  foreach v_name in array p_names loop
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.participants (name, token_hash)
    values (btrim(v_name), sha256(convert_to(v_token, 'UTF8')));
    participant := btrim(v_name);
    link := rtrim(p_site_url, '/') || '/#' || v_token;
    return next;
  end loop;
end;
$$;

revoke all on function
  public.participant_id(text),
  public.send_message(text, text),
  public.get_messages(text, bigint, bigint),
  public.register_shipment(text, bigint),
  public.confirm_received(text),
  public.get_deliveries(text),
  public.create_invites(text[], text)
from public, anon, authenticated;

grant execute on function
  public.send_message(text, text),
  public.get_messages(text, bigint, bigint),
  public.register_shipment(text, bigint),
  public.confirm_received(text),
  public.get_deliveries(text)
to anon;

commit;
