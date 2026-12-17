# Babbo Bot

Bot Telegram per il Secret Santa. Ognuno gli scrive in privato e il bot:

- riscrive il messaggio con un dizionario, mostra l'anteprima e lo pubblica nel gruppo senza dire chi lo manda;
- segna i pacchi con due riquadri, "Il pacco è stato spedito a:" e "Il pacco è stato ricevuto da:";
- dopo una spedizione chiede tracking o link del corriere e risponde in privato con un pulsante per seguire il pacco, senza pubblicarlo né salvarlo nel database;
- annuncia i pacchi ricevuti, con il riassunto di chi lo ha ricevuto e di chi lo ha ancora in transito (anche con `/riassunto`).

Può usarlo solo chi è nel gruppo. Chiunque nel gruppo può segnare un pacco per chiunque.

## Messa online

1. In Supabase, **SQL Editor**: esegui `supabase/schema.sql`, poi aggiungi i nomi (non salvarli nel repo):

   ```sql
   insert into deliveries (name) values ('Anna'), ('Bruno');
   ```

2. Pubblica la funzione: `npx supabase login`, poi `npx supabase functions deploy bot --project-ref RIFERIMENTO --use-api`.
3. In **Edge Functions > Secrets** aggiungi `BOT_TOKEN`, il token di BotFather. È una password: solo lì, mai nel repo o in chat.
4. Apri `https://RIFERIMENTO.supabase.co/functions/v1/bot`: deve rispondere "Bot collegato a Telegram."
5. Aggiungi il bot al gruppo come amministratore e scrivi `/id` nella chat e nell'argomento (o gruppo) delle consegne. Salva gli ID nei segreti `GROUP_CHAT` e `DELIVERIES_CHAT`.

6. Nel gruppo togli ai membri il permesso di scrivere e invia `/menu`: il bot pubblica e fissa i pulsanti (serve il permesso di fissare messaggi).

## Gestione (SQL Editor)

```sql
-- Correggere un pacco: waiting, shipped o received.
update deliveries set status = 'shipped' where name = 'Anna';
```

`supabase/functions/bot/dictionary.json` associa ogni forma comune alle sue varianti in minuscolo; quelle sotto `""` vengono eliminate. Aggiungi i modi di dire del vostro gruppo, esegui `npm test` e ripubblica la funzione.

## Quanto è anonimo

Gli altri vedono solo il bot, che non salva né registra chi scrive. Restano questi limiti:

- Telegram e il server ricevono il testo originale e l'identità di chi scrive. Chi gestisce il bot potrebbe modificarlo per registrarli.
- Il dizionario attenua lo stile ma non lo cancella: contenuto, dialetto e genere ("sono stata") possono tradire.
- L'ora di pubblicazione è visibile: chi vede qualcuno online in quel momento può fare ipotesi.
