# Bot release notes: pt-BR

## [3.0.6] - 2026-12-25

### Melhorias

- **Emojis próprios em todo lugar**: passos numerados, barras de progresso, setas de preço e os últimos ícones padrão agora usam a arte desértica do bot.
- **Mensagens com imagens e incorporações**: o texto delas também usa os emojis próprios.

## [3.0.5] - 2026-12-24

### Adicionado

- Recompra de gelo processado: os jogadores anunciam Processed Ice no mercado do jogo e o bot compra. Os Solari são coletados lá. Fica desligada até definir `ICE_BUYBACK_PRICE` e `GAME_DATABASE_URL`.
- Uma linha de log quando o bot se conecta ao banco de dados do jogo Dune.

### Alterado

- Cada painel agora tem sua própria arte.

## [3.0.4] - 2026-12-23

### Alterações

- `/chat feedback` mostra cada avaliação com quem a fez, a pergunta, a resposta e um link para a mensagem.
- Os cargos de guilda se chamam `・Nome da guilda` sem o emoji de escudo, a menos que `GUILD_ROLES_EMOJI` esteja definido. Os canais de chat de guilda mantêm o emoji.
- Os cargos de guilda ganham um ícone próprio (um medalhão na cor do cargo com as iniciais da guilda) em servidores com ícones de cargo. Ícones definidos pela equipe são mantidos.
- Todo emoji que o bot mostra em mensagens, botões e menus agora é um ícone próprio com tema de deserto, enviado ao aplicativo na primeira vez que o bot inicia.

### Correções

- Um desafio `/duel` sem resposta agora atualiza o painel assim que o tempo acaba.
- Depois da 3.0.3, os rankings de Solari, masmorras e PvP e o painel de cotações pararam de atualizar com "not a recognized panel owned by this bot". O bot agora reconhece suas publicações mesmo com os próprios emojis.
- O painel de boas-vindas mostrava dois botões de traduzir; só o de baixo do painel ficou.
- "Unable to verify existing members" na inicialização, quando vários recursos pediam ao mesmo tempo a lista de membros ao Discord.
