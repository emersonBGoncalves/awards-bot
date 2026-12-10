// Ponto de entrada do Cloudflare Worker. O Discord manda cada interação por HTTP para cá.
import { verificarAssinatura, mensagem } from './discord.js';
import { tratar } from './bot.js';
import { verificarPrazos } from './torneio.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'GET') return new Response('🏆 Awards bot no ar.');
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405 });

    const corpo = await verificarAssinatura(request, env.DISCORD_PUBLIC_KEY);
    if (corpo === null) return new Response('Assinatura inválida', { status: 401 });

    const interacao = JSON.parse(corpo);
    try {
      return json(await tratar(interacao, env, ctx));
    } catch (e) {
      console.error(e);
      return json(mensagem({ content: `😵 Deu um erro aqui: ${e.message}` }, { efemera: true }));
    }
  },

  // Cron (wrangler.toml, a cada minuto): fecha os lotes do /tournament que passaram do prazo.
  async scheduled(evento, env, ctx) {
    ctx.waitUntil(verificarPrazos(env, evento.scheduledTime ?? Date.now()));
  },
};
