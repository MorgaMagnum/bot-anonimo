# Babbo Bot

Bot anonimo per il Secret Santa. Ognuno parla in privato col bot, che scrive in due canali comuni:

- **Chat**: i messaggi del gruppo, salvati senza firma e riscritti con un dizionario per attenuare lo stile di chi scrive.
- **Consegne**: il bot annuncia "Nome Cognome ha ricevuto il pacco" e tiene un riassunto di pacchi ricevuti, in viaggio e non ancora spediti.

Chi spedisce sceglie il destinatario e inserisce il tracking. Chi riceve lo conferma al bot: il corriere non viene controllato in automatico.

Il sito è statico (GitHub Pages), i messaggi stanno su Supabase. Il testo originale non lascia mai il dispositivo: parte solo la versione riscritta, la stessa mostrata nell'anteprima.

## Messa online

1. Crea un progetto gratuito su [supabase.com](https://supabase.com).
2. In **SQL Editor** incolla ed esegui tutto `supabase/schema.sql`.
3. In `config.js` inserisci l'URL del progetto e la chiave **publishable** (o `anon`). È pubblica per natura. Non inserire mai la chiave `secret` o `service_role`.
4. Pubblica il repo su GitHub, poi **Settings > Pages > Deploy from a branch > main, / (root)**.
5. In **SQL Editor** crea i link personali, con nome e cognome e l'indirizzo del tuo sito:

   ```sql
   select * from create_invites(array['Anna Blu', 'Bruno Re'], 'https://UTENTE.github.io/REPO');
   ```

   I link compaiono **una volta sola**. Manda a ciascuno il suo in privato e non salvarli nel repo, che è pubblico.

## Gestione (SQL Editor)

```sql
-- Disattivare un link: elimina la persona e lo stato del suo pacco.
-- Per dargliene uno nuovo, poi riesegui create_invites solo con quel nome.
delete from participants where name = 'Anna Blu';

-- Annullare una conferma di ricezione data per errore.
update deliveries set received_hour = null
where recipient_id = (select id from participants where name = 'Anna Blu');

-- Eliminare un messaggio.
delete from messages where id = 123;
```

## Dizionario

`dictionary.json` associa una forma comune alle sue varianti, scritte in minuscolo:

```json
"comunque": ["cmq", "in ogni caso"]
```

Le varianti sotto `""` vengono eliminate. Aggiungi i modi di dire tipici del vostro gruppo: sono quelli che tradiscono di più. Una variante può stare in una sola voce. `npm install` e poi `npm test` controllano che il dizionario sia coerente.

## Quanto è anonima

Accanto ai messaggi non viene salvato l'autore, e l'orario è arrotondato all'ora. Restano però questi limiti:

- **Il dizionario attenua lo stile, non lo cancella.** Contenuto, errori insoliti, dialetto, costruzione delle frasi e genere ("sono stata") possono tradire chi scrive. Rileggi l'anteprima.
- **Chi ha la chat aperta vede arrivare i messaggi in diretta.** Se siete nella stessa stanza, può collegarli a chi sta scrivendo.
- **L'organizzatore crea i link**, quindi potrebbe usarli per entrare al posto di altri. Nelle tabelle non trova gli autori, ma i log di Supabase possono contenere indirizzi IP e orari delle richieste.
- **Il tracking resta sul dispositivo di chi spedisce.** Il server sa solo che un pacco è in viaggio per quella persona. Se si cancellano i dati del browser, il numero va recuperato dal corriere. Chi apre "Segui su 17TRACK" lo comunica a quel sito.
- **Un link inoltrato fa entrare chi lo riceve.**
- Il limite antispam è di 200 messaggi l'ora per tutta la stanza: uno personale richiederebbe di registrare chi scrive.

Nel piano gratuito Supabase mette in pausa i progetti inattivi da circa una settimana. I messaggi restano, ma il progetto va riattivato dalla dashboard.
