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

/**
 * Uma pergunta. Na votação normal, o menu é o seletor de pessoas do próprio Discord (pelo @);
 * no desempate (opcoes = [{ id, nome }]), só os empatados.
 */
export function paginaVoto(aw, cats, votos, idx, opcoesDesempate) {
  const cat = cats[idx];
  const atual = votos.get(cat.id);
  const respondidas = cats.filter((c) => votos.has(c.id)).length;
  const opcoes = opcoesDesempate?.get(cat.id);
  const menu = opcoes
    ? {
        type: 3,
        custom_id: `v:${aw.id}:${idx}`,
        placeholder: 'Escolha 1 dos empatados',
        min_values: 1,
        max_values: 1,
        options: opcoes.map((p) => ({ label: corta(p.nome, 100), value: p.id, default: p.id === atual })),
      }
    : {
        type: 5,
        custom_id: `v:${aw.id}:${idx}`,
        placeholder: 'Escolha 1 pessoa (digite o nome para buscar)',
        min_values: 1,
        max_values: 1,
        ...(atual ? { default_values: [{ id: atual, type: 'user' }] } : {}),
      };
  return {
    embeds: [
      {
        color: AZUL,
        author: { name: `${corta(aw.name, 200)} · pergunta ${idx + 1} de ${cats.length}` },
        title: corta(cat.title, 256),
        description:
          (atual ? `Seu voto: <@${atual}>` : 'Escolha **1** pessoa do servidor no menu abaixo.') + `\n\n${barra(respondidas, cats.length)}`,
        footer: RODAPE,
      },
    ],
    components: [
      linha(menu),
      linha(
        botao('◀ Anterior', `n:${aw.id}:${idx - 1}`, 2, idx === 0),
        botao('Pular ▶', `n:${aw.id}:${idx + 1}`, 2, idx === cats.length - 1),
        botao('📋 Revisar e confirmar', `r:${aw.id}`, 3),
      ),
    ],
  };
}

export function paginaRevisao(aw, cats, votos, confirmado) {
  const linhas = cats.map((c, k) => {
    const alvo = votos.get(c.id);
    return `**${k + 1}.** ${escapar(c.title)}\n↳ ${alvo ? `<@${alvo}>` : '*em branco*'}`;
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
