// Apuração e montagem das mensagens de resultado. Funções puras, sem banco nem rede.

export const OURO = 0xf1c40f;

/** Escapa os caracteres de formatação do Discord para nomes e títulos aparecerem como foram escritos. */
export const escapar = (t) => String(t).replace(/([\\*_~`|])/g, '\\$1');
export const corta = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const conta = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const ordemNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');

/** Nome no resultado: a menção (@) da pessoa. */
const nomeResumo = (x) => `<@${x.id}>`;

/** Uma pessoa votada: ID do Discord e o apelido dela guardado no voto. */
const pessoa = (id, nomes, votos) => ({ id, nome: nomes.get(id) ?? 'alguém', votos });
const porVotos = (a, b) => b.votos - a.votos || ordemNome(a, b);
const doRound = (contagens, rodada, categoria) =>
  contagens.filter((r) => Number(r.round_no ?? 0) === rodada && r.category_id === categoria);

/** Placar de uma rodada de desempate, com todos os empatados (até quem ficou com 0). */
function placarDesempate(rodada, contagens, nomes) {
  const votos = doRound(contagens, rodada.round_no, rodada.category_id);
  return rodada.options
    .map((id) => pessoa(id, nomes, votos.filter((r) => r.target === id).reduce((s, r) => s + Number(r.n), 0)))
    .sort(porVotos);
}

/** Aplica as rodadas de desempate de uma pergunta, em ordem; uma rodada sem voto nenhum não muda nada. */
function aplicarDesempates(resultado, categoria, rodadas, contagens, nomes) {
  for (const rodada of rodadas.filter((r) => r.category_id === categoria)) {
    const placar = placarDesempate(rodada, contagens, nomes);
    const topo = placar[0]?.votos ?? 0;
    if (!topo) continue;
    resultado.desempate = { rodada: rodada.round_no, placar };
    resultado.vencedores = placar.filter((p) => p.votos === topo);
  }
}

/** nomes: Map(ID do Discord → apelido); contagens: [{ round_no, category_id, target, n }]. */
export function apurar(cats, nomes, contagens, rodadas = []) {
  return cats.map((c) => {
    const ranking = doRound(contagens, 0, c.id)
      .map((r) => pessoa(r.target, nomes, Number(r.n)))
      .sort(porVotos);
    const votos = ranking[0]?.votos ?? 0;
    const resultado = { categoria: c.id, titulo: c.title, ranking, votos, vencedores: votos ? ranking.filter((r) => r.votos === votos) : [] };
    aplicarDesempates(resultado, c.id, rodadas, contagens, nomes);
    return resultado;
  });
}

/**
 * O prêmio final vai para quem ganhou mais perguntas; empate numa pergunta conta para todos os empatados.
 * Ele não tem voto próprio, então nunca vai para desempate: se empatar, fica empatado.
 */
export function melhorAmigo(apuracao) {
  const placar = new Map();
  for (const p of apuracao)
    for (const v of p.vencedores) {
      const atual = placar.get(v.id) ?? { id: v.id, nome: v.nome, premios: 0 };
      atual.premios++;
      placar.set(v.id, atual);
    }
  const ranking = [...placar.values()].sort((a, b) => b.premios - a.premios || ordemNome(a, b));
  const premios = ranking[0]?.premios ?? 0;
  return { ranking, premios, vencedores: premios ? ranking.filter((r) => r.premios === premios) : [] };
}

/**
 * Perguntas que ainda estão empatadas e podem ir para uma nova rodada.
 * O prêmio final nunca vai para desempate: ele não tem voto, sai da contagem dos prêmios (empatou, fica empatado).
 */
export function empatesPendentes(apuracao) {
  return apuracao
    .filter((p) => p.vencedores.length > 1)
    .map((p) => ({ category_id: p.categoria, titulo: p.titulo, empatados: p.vencedores }));
}

// ---------- Resultado final: uma citação só, uma linha por prêmio ----------
// Texto comum sai no cinza padrão do Discord e parece apagado ao lado do negrito: o que importa vai em negrito.

const quem = (lista) => lista.map(nomeResumo).join(' / '); // "<@a> / <@b>"

function linhaPergunta(p) {
  const t = `**${escapar(p.titulo)}:**`;
  if (!p.vencedores.length) return `${t} **ninguém** 🦗`;
  let l = `${t} ${quem(p.vencedores)} · **${p.vencedores.length > 1 ? `empate, ${conta(p.votos, 'voto', 'votos')} cada` : conta(p.votos, 'voto', 'votos')}**`;
  if (p.desempate) l += ` · ⚖️ **${p.desempate.placar.map((x) => x.votos).join(' x ')} no desempate**`;
  return l;
}

function linhaMelhor(aw, melhor) {
  const t = `👑 **${escapar(aw.final_title)}:**`;
  if (!melhor.vencedores.length) return `${t} **ninguém**`;
  return `${t} ${quem(melhor.vencedores)}${melhor.vencedores.length > 1 ? ' · **empate**' : ''}`;
}

/**
 * O resultado num cartão com a barra dourada (escolhido pelo usuário: citação deixa o texto apagado, e "##" em
 * toda linha espaça demais): uma linha por pergunta no tamanho normal e o prêmio final grande ("##") no fim.
 * Se passar do tamanho de um cartão, continua em outros, sem partir linha no meio. Devolve as mensagens a postar.
 */
export function resultadoMensagens(aw, apuracao, melhor, eleitores, limite = 3500) {
  const linhas = [...apuracao.map(linhaPergunta), '', `## ${linhaMelhor(aw, melhor)}`].map((l) => corta(l, limite));
  const partes = [];
  let atual = '';
  for (const l of linhas) {
    if (atual && atual.length + 1 + l.length > limite) {
      partes.push(atual);
      atual = l;
    } else atual = atual ? `${atual}\n${l}` : l;
  }
  if (atual) partes.push(atual);
  return partes.map((description, k) => ({
    embeds: [
      {
        color: OURO,
        ...(k === 0 ? { title: corta(`🏆 ${aw.name}`, 256) } : {}),
        description: description.replace(/^\n+/, ''),
        ...(k === partes.length - 1 ? { footer: { text: conta(eleitores, 'pessoa votou', 'pessoas votaram') } } : {}),
      },
    ],
  }));
}
