# 🏆 Awards bot

Bot de Discord para o **Awards do servidor**: aquela votação de fim de ano com perguntas como
*"Amigo" mais animado do ano*, em que cada pessoa escolhe 1 pessoa do servidor (pelo @) por pergunta, com **voto secreto**,
e no fim o bot posta o resultado.

Também faz **torneios mata-mata** (`/tournament`): cadastra os participantes, sorteia a chave e vota os confrontos
em lotes, com a chave atualizada em imagem a cada lote.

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

## Torneio (`/tournament`)

Um torneio mata-mata com votação: dá para fazer de jogos, filmes, comidas, o que for. Um torneio ativo por vez em cada servidor.

| Comando | O que faz |
| --- | --- |
| `/tournament criar nome:` | Cria o torneio (rascunho). O nome é obrigatório. |
| `/tournament adicionar` | Abre um formulário para pôr participantes, **um por linha** (numeração e marcadores são ignorados; repetidos também). Pode usar várias vezes. Até 128. |
| `/tournament remover participante:` | Tira alguém da lista (o nome aparece ao digitar). Só antes de iniciar. |
| `/tournament participantes` | Mostra a lista e quantas fases a chave vai ter. |
| `/tournament iniciar confrontos: horas:` | Sorteia a chave e abre a votação **no canal do comando**. `confrontos` = quantos confrontos votar por vez; `horas` = quanto tempo cada lote fica aberto (aceita fração, como `0.5`). |
| `/tournament chave` | Posta a chave atualizada no canal. |
| `/tournament fechar` | Fecha agora o lote aberto, sem esperar o prazo. |
| `/tournament apagar` | Apaga o torneio (pede confirmação). |

**Como anda:**

- **Sorteio:** a 1ª fase é sorteada no `iniciar`. Se a quantidade não for 4, 8, 16, 32..., alguns passam direto para a 2ª fase (também sorteados, espalhados pela chave).
- **Lotes:** cada lote tem até `confrontos` confrontos, **só da fase atual**: na semifinal, o lote tem só as semis, mesmo que o número seja maior.
- **Voto:** como no `/awards`: a mensagem do canal lista os confrontos do lote e tem o botão **🗳️ Votar**, que abre uma **cédula só sua**, um confronto por vez (os dois lados como botões, o seu voto em verde, ◀ Anterior / Próximo ▶ e a 📋 Revisão com todos). Votar leva sozinho ao próximo sem voto; dá para trocar até o lote fechar. A mensagem do canal mostra só **quantas pessoas já votaram**; o voto é secreto (fica só o HMAC de quem votou) e o placar só sai quando o lote fecha.
- **Fechamento:** o lote fecha sozinho no prazo (um cron da Cloudflare confere a cada minuto). As mensagens de votação perdem os botões e mostram o placar, sai um resumo do lote, a chave atualizada e o próximo lote (com @here).
- **Empate:** o bot chama quem organiza, que escolhe nos botões: **🔁 Revotar** (o confronto volta no próximo lote) ou qual dos dois passa.
- **Fim:** quando a final é decidida, o bot anuncia o campeão (@here) com a chave completa.

**A chave em imagem:** fundo escuro, os dois lados se encontrando na final, verde para quem passou, amarelo para empate,
roxo para o que está em votação e, no fim, o caminho do campeão em dourado. Quem tira a foto da página é o
**Browser Run** da Cloudflare (grátis: 10 minutos por dia, uma foto a cada 10 segundos; cada foto gasta uns 2 segundos).
Sem o token dele, ou se o limite do dia acabar, a chave sai em **texto colorido** (bloco `ansi`, partes de 16 participantes).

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
   # Opcional, para a chave do /tournament em imagem (sem eles, sai em texto):
   npx wrangler secret put CLOUDFLARE_ACCOUNT_ID     # o Account ID da conta (npx wrangler whoami)
   npx wrangler secret put CLOUDFLARE_BROWSER_TOKEN  # token de API só com a permissão "Browser Run: Edit"
   ```
   Ponha a *Public Key* em `DISCORD_PUBLIC_KEY` no `wrangler.toml` e publique com `npm run deploy`.
3. **Ligar os dois:** no portal do Discord, em *General Information > Interactions Endpoint URL*, cole o endereço
   do Worker (`https://awards-bot.<sua-conta>.workers.dev`).
4. **Registrar os comandos:** copie `.env.example` para `.env`, preencha `DISCORD_APP_ID` e `DISCORD_TOKEN`
   e rode `npm run comandos`. O `.env` não vai para o GitHub.
5. **Convidar para o servidor:** use o link
   `https://discord.com/oauth2/authorize?client_id=SEU_APP_ID&scope=bot+applications.commands&permissions=52224`
   (ver canais, enviar mensagens, inserir links e anexar arquivos: é o que o bot precisa para postar no canal de destino e a imagem da chave).

## Desenvolvimento

```sh
npm test        # testes (Node, com um SQLite em memória no lugar do D1)
npm run dev     # roda o Worker localmente
```

## Licença

MIT
