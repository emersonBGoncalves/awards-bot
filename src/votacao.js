// Telas da votação. Todas aparecem em mensagens efêmeras: só quem está votando vê.
import { linha, botao } from './discord.js';
import { escapar, corta } from './resultados.js';

const AZUL = 0x5865f2;
const VERDE = 0x57f287;
const RODAPE = { text: '🔒 Só você vê esta mensagem. O voto é secreto.' };

function barra(feitas, total) {
  const cheias = Math.round((feitas / total) * 10);
  return `${'▰'.repeat(cheias)}${'▱'.repeat(10 - cheias)} ${feitas}/${total}`;
}

export function primeiraSemVoto(cats, votos) {
  const k = cats.findIndex((c) => !votos.has(c.id));
  return k === -1 ? cats.length : k;
}

export function paginaVoto(aw, cats, listas, porId, votos, idx) {
  const cat = cats[idx];
  const atual = votos.get(cat.id);
  const nomeAtual = porId.get(atual)?.name;
  const opcoes = listas.get(cat.id) ?? [];
  const respondidas = cats.filter((c) => votos.has(c.id)).length;
  return {
    embeds: [
      {
        color: AZUL,
        author: { name: `${corta(aw.name, 200)} · pergunta ${idx + 1} de ${cats.length}` },
        title: corta(cat.title, 256),
        description:
          (nomeAtual ? `Seu voto: **${escapar(nomeAtual)}**` : 'Escolha **1** pessoa no menu abaixo.') +
          `\n\n${barra(respondidas, cats.length)}`,
        footer: RODAPE,
      },
    ],
    components: [
      linha({
        type: 3,
        custom_id: `v:${aw.id}:${idx}`,
        placeholder: 'Escolha 1 pessoa',
        min_values: 1,
        max_values: 1,
        options: opcoes.map((x) => ({ label: corta(x.name, 100), value: String(x.id), default: x.id === atual })),
      }),
      linha(
        botao('◀ Anterior', `n:${aw.id}:${idx - 1}`, 2, idx === 0),
        botao('Pular ▶', `n:${aw.id}:${idx + 1}`, 2, idx === cats.length - 1),
        botao('📋 Revisar e confirmar', `r:${aw.id}`, 3),
      ),
    ],
  };
}

export function paginaRevisao(aw, cats, porId, votos, confirmado) {
  const nome = (id) => porId.get(id)?.name;
  const linhas = cats.map((c, k) => {
    const n = nome(votos.get(c.id));
    return `**${k + 1}.** ${escapar(c.title)}\n↳ ${n ? `**${escapar(n)}**` : '*em branco*'}`;
  });
  const brancos = cats.length - cats.filter((c) => votos.has(c.id)).length;
  let aviso = confirmado
    ? '✅ **Seus votos já estão confirmados.** O que você mudar agora vale na hora.'
    : '⚠️ **Ainda não contou!** Clique em **Confirmar votos** para valer.';
  if (brancos) aviso += `\n${brancos === 1 ? '1 pergunta ficou' : `${brancos} perguntas ficaram`} em branco.`;
  return {
    embeds: [
      {
        color: confirmado ? VERDE : AZUL,
        author: { name: corta(aw.name, 200) },
        title: '📋 Seus votos',
        description: corta(`${linhas.join('\n')}\n\n${aviso}`, 4000),
        footer: RODAPE,
      },
    ],
    components: [
      linha({
        type: 3,
        custom_id: `ir:${aw.id}`,
        placeholder: '✏️ Mudar o voto de uma pergunta…',
        options: cats.map((c, k) => ({ label: corta(`${k + 1}. ${c.title}`, 100), value: String(k) })),
      }),
      linha(botao(confirmado ? '✅ Pronto' : '✅ Confirmar votos', `ok:${aw.id}`, 3)),
    ],
  };
}

export function paginaConfirmado(aw, cats, votos) {
  const feitas = cats.filter((c) => votos.has(c.id)).length;
  return {
    embeds: [
      {
        color: VERDE,
        title: '✅ Votos confirmados!',
        description:
          `Você votou em **${feitas} de ${cats.length}** perguntas do **${escapar(aw.name)}**.\n\n` +
          'Mudou de ideia? Clique em **Votar** de novo enquanto a votação estiver aberta.',
        footer: RODAPE,
      },
    ],
    components: [],
  };
}
