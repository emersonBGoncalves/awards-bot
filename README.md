# 🏆 Awards bot

Bot de Discord para o **Awards do servidor**: aquela votação de fim de ano com perguntas como
*"Amigo" mais animado do ano*, em que cada pessoa vota em 1 indicado por pergunta, com **voto secreto**,
e depois os prêmios são **revelados um por um** ao vivo na call.

- Roda de graça na **Cloudflare** (Workers + banco D1). Fica no ar o tempo todo, sem PC ligado.
- Não usa biblioteca nem conexão permanente com o Discord: cada clique chega por HTTP e é respondido na hora.

## Como funciona

### Para quem organiza (precisa da permissão *Gerenciar Servidor*)

| Comando | O que faz |
| --- | --- |
| `/awards criar nome:` | Cria o Awards (rascunho). Se já teve um antes, copia as perguntas e os indicados dele. Opcional: `premio_final:` (padrão: *Melhor "amigo" do ano*). |
| `/awards categorias` | Abre a lista de perguntas, uma por linha (até 25). Na primeira vez já vem um modelo pronto. |
| `/awards indicados` | Lista **geral** de quem pode ser votado: escolha pelo **@** e/ou escreva **nomes** (apelidos, quem não está no servidor). Até 25. |
| `/awards indicados categoria:` | Lista **própria** de uma pergunta. Mandar igual à geral volta a usar a geral. |
| `/awards ver` | Mostra perguntas, indicados e quantos votaram. |
| `/awards abrir` | Abre a votação e posta o botão **🗳️ Votar** no canal, com a lista de todos os indicados (sem repetir). |
| `/awards status` | Quantas pessoas confirmaram (sem dizer quem nem em quem). |
| `/awards encerrar canal:` | Fecha a votação (ou a rodada de desempate) e avisa se houve empate. O `canal:` opcional vira o destino do aviso, da revelação e do resumo. |
| `/awards desempate` | **Opcional:** nova rodada só com as perguntas empatadas e só os empatados. Se não usar, fica empatado mesmo. |
| `/awards revelar canal:` | Posta os resultados com os botões **Revelar próximo 🏆** e **Revelar tudo ⏩** no canal de destino. |
| `/awards resumo canal:` | Posta o resultado completo em texto, no formato clássico, para guardar. |
| `/awards apagar` | Apaga o Awards atual (pede confirmação). |

### Para quem vota

**Só os indicados votam:** quem não estiver na lista pelo **@** recebe um aviso e não vota
(um nome escrito igual ao apelido de alguém marcado pelo @ conta como essa pessoa).
Clicar em **🗳️ Votar**. As telas aparecem **só para você** (mensagens efêmeras): uma pergunta por vez,
um menu com os indicados, e no fim a revisão com o botão **Confirmar votos**. Dá para mudar até a votação fechar.

### A revelação

Cada clique em **Revelar próximo** posta um cartão com o vencedor, os votos e quem mais foi votado.
Depois da última pergunta vem o *"E..."* e o cartão do prêmio final, com o ranking de quem levou mais troféus.
No fim sai o resumo no formato de sempre:

> O prêmio de ***'"Amigo" mais animado do ano'*** foi para: 🏆 ***Emerson*** com **7** votos
> O prêmio de ***'"Amigo" mais otaku do ano'*** foi para: 🏆 ***Vitor / Tio A*** - Empate - **3 / 3** votos

O prêmio final vai para quem ganhou mais perguntas (empate numa pergunta conta para todos os empatados).
A mesma pessoa em listas diferentes é somada: pelo @ é a mesma conta; escrita à mão, o mesmo nome.

### Sobre o sigilo

O banco não guarda o ID de quem votou: guarda um **HMAC-SHA256** do ID com um segredo (`VOTER_SECRET`),
diferente para cada Awards. Isso basta para impedir voto duplo sem deixar "quem votou em quem" legível no banco.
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
