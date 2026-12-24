# Bot release notes: pl

## [3.0.5] - 2026-12-24

### Dodano

- Skup przetworzonego lodu: gracze wystawiają Processed Ice na giełdzie w grze, a bot go kupuje. Solari odbiera się na giełdzie. Funkcja jest wyłączona, dopóki nie ustawisz `ICE_BUYBACK_PRICE` i `GAME_DATABASE_URL`.
- Wpis w logu, gdy bot połączy się z bazą danych gry Dune.

### Zmieniono

- Każdy panel ma teraz własną grafikę.

## [3.0.4] - 2026-12-23

### Zmiany

- `/chat feedback` pokazuje każdą ocenę z jej autorem, pytaniem, odpowiedzią i linkiem do wiadomości.
- Role gildii nazywają się `・Nazwa gildii` bez emoji tarczy, chyba że ustawiono `GUILD_ROLES_EMOJI`. Kanały czatu gildii zachowują emoji.
- Na serwerach z ikonami ról role gildii dostają własną ikonę (medalion w kolorze roli z inicjałami gildii). Ikony ustawione przez obsługę zostają.
- Każde emoji, które bot pokazuje w wiadomościach, przyciskach i menu, to teraz jego własna pustynna ikona, przesyłana do aplikacji przy pierwszym uruchomieniu bota.

### Poprawki

- Wyzwanie `/duel` bez odpowiedzi aktualizuje teraz swój panel, gdy tylko skończy się czas.
- Po 3.0.3 rankingi Solari, lochów i PvP oraz panel kursów handlu przestały się odświeżać z komunikatem „not a recognized panel owned by this bot”. Bot rozpoznaje teraz swoje wpisy także z własnymi emoji.
- Panel powitalny pokazywał dwa przyciski tłumaczenia; został tylko ten pod panelem.
- „Unable to verify existing members” przy starcie, gdy kilka funkcji naraz prosiło Discord o listę członków.
