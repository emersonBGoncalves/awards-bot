# 🏆 Awards bot

Bot de Discord para o **Awards do servidor**: aquela votação de fim de ano com perguntas como
*"Amigo" mais animado do ano*, em que cada pessoa escolhe 1 pessoa do servidor (pelo @) por pergunta, com **voto secreto**,
e no fim o bot posta o resultado.

- Roda de graça na **Cloudflare** (Workers + banco D1). Fica no ar o tempo todo, sem PC ligado.
- Não usa biblioteca nem conexão permanente com o Discord: cada clique chega por HTTP e é respondido na hora.

## Como funciona

### Para quem organiza (precisa da permissão *Gerenciar Servidor*)

| Comando | O que faz |
| --- | --- |
| `/awards criar nome:` | Cria o Awards (rascunho). Se já teve um antes, copia as perguntas dele. O prêmio final é sempre o *Melhor "amigo" do ano*. |
| `/awards categorias` | Abre a lista de perguntas, uma por linha (até 25). Na primeira vez já vem um modelo pronto. |
| `/awards ver` | Mostra as perguntas e quantos votaram. |
| `/awards abrir` | Abre a votação e posta no canal o aviso para @here e o botão **🗳️ Votar**. |
| `/awards status` | Quantas e quais pessoas já confirmaram os votos (sem dizer em quem votaram). |
| `/awards encerrar canal:` | Fecha a votação (ou a rodada de desempate) e posta o resultado final. Com empate, pergunta antes: **⚖️ Desempatar** (nova votação só entre os empatados) ou **📜 Postar o resultado assim mesmo**. O `canal:` opcional é onde o resultado sai (padrão: o canal do comando). |
| `/awards desempate` | Abre o desempate pelo comando, igual ao botão **⚖️ Desempatar** (se a mensagem do encerrar se perder). O aviso do desempate também chama o @here. |
| `/awards apagar` | Apaga o Awards atual (pede confirmação). |

### Para quem vota

**Qualquer um do servidor vota**, e não há lista de indicados: em cada pergunta você escolhe **1 pessoa do servidor pelo @**
(o menu de pessoas do próprio Discord; digite o nome para buscar). Bots não podem ser escolhidos.
Clicar em **🗳️ Votar**. As telas aparecem **só para você** (mensagens efêmeras): uma pergunta por vez,
o menu de pessoas, e no fim a revisão com o botão **Confirmar votos**. Dá para mudar até a votação fechar.

### O resultado

Sai num cartão com a barra dourada: uma linha por pergunta e, no fim, o prêmio final em letra grande.

> **🏆 Awards 2026**
> **"Amigo" mais animado do ano:** @Emerson · **7 votos**
> **"Amigo" mais otaku do ano:** @Tio A / @Vitor · **empate, 3 votos cada**
> ## 👑 **Melhor "amigo" do ano:** @Emerson
> <sub>12 pessoas votaram</sub>

O prêmio final vai para quem ganhou mais perguntas (empate numa pergunta conta para todos os empatados).
Ele não tem voto, então nunca vai para desempate: se empatar, fica empatado.
As menções (@) não notificam ninguém.

### Sobre o sigilo

O banco não guarda o ID de quem votou: guarda um **HMAC-SHA256** do ID com um segredo (`VOTER_SECRET`),
diferente para cada Awards. Isso basta para impedir voto duplo sem deixar "quem votou em quem" legível no banco.
Para o `/awards status`, o ID de quem confirmou fica numa tabela à parte (`participants`), sem ligação com os votos.
Quem confirmou antes de essa tabela existir é descoberto pelo próprio status: o bot calcula o HMAC de cada membro
do servidor e compara com as confirmações (precisa do **Server Members Intent** ligado no Developer Portal, aba Bot).
Quem tiver ao mesmo tempo o segredo e acesso ao banco conseguiria, em tese, recalcular; entre amigos, é mais do que suficiente.

## Instalação

Precisa de Node 22+ e de contas gratuitas no Discord Developer Portal e na Cloudflare.

1. **App no Discord:** em <https://discord.com/developers/applications>, crie um app. Anote o *Application ID* e a *Public Key*.
2. **Cloudflare:**
   ```sh
   npm install
   npx wrangler login
   npx wrangler d1 create awards-bot      # copie o database_id para o wrangler.toml
   npm run banco:criar                    # cria as tabelas
   npx wrangler secret put VOTER_SECRET   # cole um texto aleatório longo
   npx wrangler secret put DISCORD_TOKEN  # token do bot (aba Bot > Reset Token)
   ```
   Ponha a *Public Key* em `DISCORD_PUBLIC_KEY` no `wrangler.toml` e publique com `npm run deploy`.
3. **Ligar os dois:** no portal do Discord, em *General Information > Interactions Endpoint URL*, cole o endereço
   do Worker (`https://awards-bot.<sua-conta>.workers.dev`).
4. **Registrar o comando:** copie `.env.example` para `.env`, preencha `DISCORD_APP_ID` e `DISCORD_TOKEN`
   e rode `npm run comandos`. O `.env` não vai para o GitHub.
5. **Convidar para o servidor:** use o link
   `https://discord.com/oauth2/authorize?client_id=SEU_APP_ID&scope=bot+applications.commands&permissions=19456`
   (ver canais, enviar mensagens e inserir links: é o que o bot precisa para postar no canal de destino).

## Desenvolvimento

```sh
npm test        # testes (Node, com um SQLite em memória no lugar do D1)
npm run dev     # roda o Worker localmente
```

## Licença

MIT
