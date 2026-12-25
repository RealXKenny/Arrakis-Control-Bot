# Bot release notes: de

## [3.0.6] - 2026-12-25

### Verbesserungen

- **Eigene Emojis überall**: Nummerierte Schritte, Fortschrittsbalken, Preispfeile und die letzten Standard-Symbole nutzen jetzt die eigenen Wüstengrafiken des Bots.
- **Nachrichten mit Bildern und Embeds**: Auch ihr Text nutzt die eigenen Emojis.

## [3.0.5] - 2026-12-24

### Hinzugefügt

- Ankauf von verarbeitetem Eis: Spieler bieten Processed Ice auf der Börse im Spiel an und der Bot kauft es. Die Solari holen sie dort ab. Ausgeschaltet, bis `ICE_BUYBACK_PRICE` und `GAME_DATABASE_URL` gesetzt sind.
- Eine Log-Zeile, wenn der Bot sich mit der Dune-Spieldatenbank verbindet.

### Geändert

- Jedes Panel hat jetzt sein eigenes Bild.

## [3.0.4] - 2026-12-23

### Geändert

- `/chat feedback` zeigt jede Bewertung mit der Person, der Frage, der Antwort und einem Link zur Nachricht.
- Gildenrollen heißen `・Gildenname` ohne das Schild-Emoji, sofern `GUILD_ROLES_EMOJI` nicht gesetzt ist. Gilden-Chatkanäle behalten das Emoji.
- Gildenrollen bekommen auf Servern mit Rollensymbolen ein eigenes Symbol (ein Medaillon in der Rollenfarbe mit den Initialen der Gilde). Vom Team gesetzte Symbole bleiben erhalten.
- Jedes Emoji, das der Bot in Nachrichten, Buttons und Menüs zeigt, ist jetzt eines seiner eigenen Wüstensymbole. Sie werden beim ersten Start des Bots in die Anwendung hochgeladen.

### Behoben

- Eine unbeantwortete `/duel`-Herausforderung aktualisiert ihr Panel jetzt, sobald die Zeit abläuft.
- Nach 3.0.3 wurden die Ranglisten für Solari, Dungeons und PvP und das Panel mit den Handelskursen nicht mehr aktualisiert, mit der Meldung „not a recognized panel owned by this bot“. Der Bot erkennt seine Beiträge jetzt auch mit seinen eigenen Emojis.
- Das Willkommens-Panel zeigte zwei Übersetzen-Buttons; nur der unter dem Panel ist geblieben.
- „Unable to verify existing members“ beim Start, wenn mehrere Funktionen Discord gleichzeitig nach der Mitgliederliste fragten.
