# Bot release notes: it

## [3.0.6] - 2026-12-25

### Miglioramenti

- **Emoji personalizzate ovunque**: passaggi numerati, barre di avanzamento, frecce dei prezzi e le ultime icone predefinite ora usano la grafica desertica del bot.
- **Messaggi con immagini ed embed**: anche il loro testo usa le emoji personalizzate.

## [3.0.5] - 2026-12-24

### Aggiunte

- Riacquisto del ghiaccio lavorato: i giocatori mettono in vendita Processed Ice sul mercato di gioco e il bot lo compra. I Solari si ritirano lì. È disattivato finché non si impostano `ICE_BUYBACK_PRICE` e `GAME_DATABASE_URL`.
- Una riga di log quando il bot si collega al database di gioco di Dune.

### Modifiche

- Ogni pannello ha ora una propria immagine.

## [3.0.4] - 2026-12-23

### Modifiche

- `/chat feedback` mostra ogni valutazione con chi l’ha data, la domanda, la risposta e un link al messaggio.
- I ruoli di gilda si chiamano `・Nome gilda` senza l’emoji dello scudo, a meno che non sia impostato `GUILD_ROLES_EMOJI`. I canali chat di gilda mantengono l’emoji.
- I ruoli di gilda hanno una propria icona (un medaglione del colore del ruolo con le iniziali della gilda) sui server con le icone dei ruoli. Le icone impostate dallo staff restano.
- Ogni emoji che il bot mostra in messaggi, pulsanti e menu è ora una sua icona a tema deserto, caricata nell’applicazione al primo avvio del bot.

### Correzioni

- Una sfida `/duel` senza risposta ora aggiorna il suo pannello appena scade il tempo.
- Dopo la 3.0.3, le classifiche Solari, dungeon e PvP e il pannello dei tassi di scambio non si aggiornavano più con «not a recognized panel owned by this bot». Ora il bot riconosce i suoi messaggi anche con le proprie emoji.
- Il pannello di benvenuto mostrava due pulsanti Traduci; resta solo quello sotto il pannello.
- «Unable to verify existing members» all’avvio, quando più funzioni chiedevano insieme a Discord l’elenco dei membri.
