# Bot release notes: es

## [3.0.6] - 2026-12-25

### Mejoras

- **Emojis propios en todas partes**: los pasos numerados, las barras de progreso, las flechas de precio y los últimos iconos predeterminados usan ahora el arte desértico del bot.
- **Mensajes con imágenes e incrustaciones**: su texto también usa los emojis propios.

## [3.0.5] - 2026-12-24

### Añadido

- Recompra de hielo procesado: los jugadores ponen Processed Ice a la venta en el mercado del juego y el bot lo compra. Los Solari se cobran allí. Está desactivada hasta que se configuren `ICE_BUYBACK_PRICE` y `GAME_DATABASE_URL`.
- Una línea de registro cuando el bot se conecta a la base de datos del juego Dune.

### Cambiado

- Cada panel tiene ahora su propia imagen.

## [3.0.4] - 2026-12-23

### Cambios

- `/chat feedback` muestra cada valoración con quién la dio, la pregunta, la respuesta y un enlace al mensaje.
- Los roles de gremio se llaman `・Nombre del gremio` sin el emoji del escudo, salvo que se defina `GUILD_ROLES_EMOJI`. Los canales de chat de gremio conservan el emoji.
- Los roles de gremio reciben su propio icono (un medallón del color del rol con las iniciales del gremio) en los servidores con iconos de rol. Se conservan los iconos puestos por el personal.
- Todos los emojis que el bot muestra en sus mensajes, botones y menús son ahora iconos propios de temática desértica, que se suben a la aplicación la primera vez que el bot arranca.

### Correcciones

- Un reto `/duel` sin respuesta actualiza ahora su panel en cuanto se acaba el tiempo.
- Tras la 3.0.3, las clasificaciones de Solari, mazmorras y PvP y el panel de cotizaciones dejaron de actualizarse con «not a recognized panel owned by this bot». El bot ahora reconoce sus publicaciones cuando usan sus propios emojis.
- El panel de bienvenida mostraba dos botones de traducir; solo queda el de debajo del panel.
- «Unable to verify existing members» al arrancar, cuando varias funciones pedían a la vez la lista de miembros a Discord.
