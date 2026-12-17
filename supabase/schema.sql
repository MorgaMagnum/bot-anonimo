-- Stato dei pacchi. Da eseguire nell'SQL Editor di Supabase (si può rieseguire).
-- Non esiste alcuna tabella con messaggi o mittenti: la chat vive solo su Telegram.

create table if not exists public.deliveries (
  id smallint generated always as identity primary key,
  name text not null unique check (char_length(name) between 1 and 40),
  status text not null default 'waiting' check (status in ('waiting', 'shipped', 'received'))
);

-- Solo la funzione del bot può leggere e aggiornare.
alter table public.deliveries enable row level security;
revoke all on public.deliveries from public, anon, authenticated;
grant select, update on public.deliveries to service_role;
