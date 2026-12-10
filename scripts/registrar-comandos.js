// Registra (ou atualiza) os comandos /awards e /tournament no Discord. Rode uma vez, e de novo se mudar src/comandos.js:
//   npm run comandos
// Lê DISCORD_APP_ID e DISCORD_TOKEN do arquivo .env (que não vai para o GitHub).
import { COMANDOS } from '../src/comandos.js';

const { DISCORD_APP_ID, DISCORD_TOKEN } = process.env;
if (!DISCORD_APP_ID || !DISCORD_TOKEN) {
  console.error('Faltam DISCORD_APP_ID e/ou DISCORD_TOKEN no arquivo .env (veja .env.example).');
  process.exit(1);
}

const r = await fetch(`https://discord.com/api/v10/applications/${DISCORD_APP_ID}/commands`, {
  method: 'PUT',
  headers: { authorization: `Bot ${DISCORD_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify(COMANDOS),
});
if (!r.ok) {
  console.error(`Erro ${r.status}:`, await r.text());
  process.exit(1);
}
const registrados = await r.json();
console.log(`✅ Comandos registrados: ${registrados.map((c) => '/' + c.name).join(', ')}`);
