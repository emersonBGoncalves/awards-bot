// Apuração e montagem das mensagens de resultado. Funções puras, sem banco nem rede.

export const OURO = 0xf1c40f;
const ROXO = 0x9b59b6;
const ESCURO = 0x2b2d31;
const MEDALHAS = ['🥇', '🥈', '🥉'];

/** Escapa os caracteres de formatação do Discord para nomes e títulos aparecerem como foram escritos. */
export const escapar = (t) => String(t).replace(/([\\*_~`|])/g, '\\$1');
export const corta = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
const conta = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const ordemNome = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR');

export function juntarNomes(nomes) {
  if (nomes.length <= 1) return nomes.join('');
  return `${nomes.slice(0, -1).join(', ')} & ${nomes.at(-1)}`;
}

/** Posição de cada item (1, 2, 2, 4...) num ranking já ordenado pelo campo dado. */
const posicoes = (ranking, campo) => ranking.map((r) => 1 + ranking.filter((o) => o[campo] > r[campo]).length);

/** Nome para o resumo em texto: a menção (@) da pessoa. */
const nomeResumo = (x) => `<@${x.id}>`;
const mencoes = (lista) => lista.map((x) => `<@${x.id}>`).join(' ');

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

const placarTexto = (placar, nome = (p) => escapar(p.nome)) => placar.map((p) => `${nome(p)} ${p.votos}`).join(' x ');

// ---------- Resultado completo em texto, para guardar: um bloco de citação por prêmio ----------

const quem = (lista) => juntarNomes(lista.map(nomeResumo)); // "<@a>, <@b> & <@c>"

/** Linha do vencedor (ou dos empatados) de um prêmio, dentro da citação. */
function linhaVencedor(r, valor, um, varios) {
  const { vencedores } = r;
  if (!vencedores.length) return null;
  if (vencedores.length === 1) return `> 🏆 ${quem(vencedores)} · **${conta(valor, um, varios)}**`;
  return `> 🤝 ${quem(vencedores)} · **empate, ${conta(valor, um, varios)} cada**`;
}

function blocoPergunta(p) {
  const linhas = [`> ### ${escapar(p.titulo)}`, linhaVencedor(p, p.votos, 'voto', 'votos') ?? '> 🦗 *Ninguém recebeu voto*'];
  if (p.desempate)
    linhas.push(
      `> -# ⚖️ ${p.vencedores.length > 1 ? 'Empatou de novo no desempate' : 'Levou no desempate'}: ${p.desempate.placar.map((x) => x.votos).join(' x ')}`,
    );
  return linhas.join('\n');
}

function blocoMelhor(aw, melhor) {
  // Sem "N prêmios" no fim: o prêmio final não tem voto, é só quem levou mais.
  const { vencedores } = melhor;
  const linhas = [
    `## 👑 ${escapar(aw.final_title)}`,
    !vencedores.length ? '> 🤷 *Ninguém levou troféu*' : vencedores.length === 1 ? `> 🏆 ${quem(vencedores)}` : `> 🤝 ${quem(vencedores)} · **empate**`,
  ];
  // Logo abaixo, quem mais levou troféu depois do(s) vencedor(es), com a posição.
  const ganhou = new Set(melhor.vencedores.map((v) => v.id));
  const pos = posicoes(melhor.ranking, 'premios');
  const resto = melhor.ranking
    .map((r, k) => ({ ...r, pos: pos[k] }))
    .filter((r) => !ganhou.has(r.id))
    .slice(0, 9)
    .map((r) => `${MEDALHAS[r.pos - 1] ?? `${r.pos}º`} ${nomeResumo(r)} ${r.premios}`);
  if (resto.length) linhas.push(`> -# ${resto.join(' · ')}`);
  return linhas.join('\n');
}

/**
 * Resultado completo em texto, em blocos de citação do Discord, dividido em mensagens de até ~1900 caracteres
 * (o limite é 2000) sem nunca partir um bloco no meio.
 */
export function resumoMensagens(aw, apuracao, melhor, limite = 1900) {
  const blocos = [
    `# 🏆 ${escapar(aw.name)}\n-# O resultado completo, para guardar`,
    ...apuracao.map(blocoPergunta),
    blocoMelhor(aw, melhor),
  ].map((b) => corta(b, limite));
  const mensagens = [];
  let atual = '';
  for (const b of blocos) {
    if (atual && atual.length + 2 + b.length > limite) {
      mensagens.push(atual);
      atual = b;
    } else atual = atual ? `${atual}\n\n${b}` : b;
  }
  if (atual) mensagens.push(atual);
  return mensagens;
}

// ---------- Cartões da revelação ao vivo ----------

export function embedAbertura(aw, eleitores, nCategorias, jaRevelados) {
  let d =
    `**${eleitores} ${eleitores === 1 ? 'pessoa votou' : 'pessoas votaram'}** em **${conta(nCategorias, 'categoria', 'categorias')}**.\n\n` +
    `Cada clique em **Revelar próximo** abre um prêmio. No fim sai o **${escapar(aw.final_title)}** e o resultado completo em texto, para guardar.`;
  if (jaRevelados) d += `\n\n*Continuando de onde parou: ${conta(jaRevelados, 'prêmio já revelado', 'prêmios já revelados')}.*`;
  return { color: OURO, title: `🏆 ${corta(aw.name, 200)}: resultados`, description: d };
}

const linhaDesempate = (r) =>
  r.desempate ? `\n⚖️ ${r.vencedores.length > 1 ? 'Empatou de novo no desempate' : 'Desempate'}: ${placarTexto(r.desempate.placar)}` : '';

export function embedCategoria(p, k, total) {
  let d;
  const m = mencoes(p.vencedores);
  if (!p.vencedores.length) d = '### Ninguém recebeu voto nesta categoria 🦗';
  else if (p.vencedores.length === 1)
    d = `# 🏆 ${escapar(p.vencedores[0].nome)}\n${m ? `${m} · ` : ''}**${conta(p.votos, 'voto', 'votos')}**`;
  else
    d = `# 🏆 ${juntarNomes(p.vencedores.map((v) => escapar(v.nome)))}\n**Empate!** ${conta(p.votos, 'voto', 'votos')} para cada${m ? `\n${m}` : ''}`;
  d += linhaDesempate(p);
  const ganhou = new Set(p.vencedores.map((v) => v.id));
  const outros = p.ranking.filter((r) => !ganhou.has(r.id) && !p.desempate?.placar.some((x) => x.id === r.id)).slice(0, 4);
  if (outros.length) d += `\n\n**Também votados**\n${outros.map((o) => `▸ ${escapar(o.nome)} · ${o.votos}`).join('\n')}`;
  return { color: OURO, author: { name: `Prêmio ${k + 1} de ${total}` }, title: corta(p.titulo, 256), description: d };
}

export function embedSuspense(aw) {
  return {
    color: ESCURO,
    description: `# E...\nAgora o último prêmio da noite, o mais importante de todos:\n## ${escapar(aw.final_title)}`,
  };
}

export function embedMelhor(aw, melhor) {
  let d;
  const m = mencoes(melhor.vencedores);
  if (!melhor.vencedores.length) d = '### Ninguém levou troféu nenhum 🤷';
  else if (melhor.vencedores.length === 1)
    d = `# 👑 ${escapar(melhor.vencedores[0].nome)}\n${m ? `${m} · ` : ''}**${conta(melhor.premios, 'prêmio', 'prêmios')}** no total`;
  else
    d = `# 👑 ${juntarNomes(melhor.vencedores.map((v) => escapar(v.nome)))}\n**Empate!** ${conta(melhor.premios, 'prêmio', 'prêmios')} para cada${m ? `\n${m}` : ''}`;
  d += linhaDesempate(melhor);
  if (melhor.ranking.length) {
    const pos = posicoes(melhor.ranking, 'premios');
    const linhas = melhor.ranking.slice(0, 10).map((r, k) => `${MEDALHAS[pos[k] - 1] ?? `${pos[k]}º`} ${escapar(r.nome)} · ${r.premios}`);
    d += `\n\n**Quem mais levou troféu**\n${linhas.join('\n')}`;
  }
  return { color: ROXO, title: `👑 ${corta(aw.final_title, 250)}`, description: d };
}

/** Um passo por clique: cada categoria, depois o "E...", depois o prêmio final. */
export function passosRevelacao(aw, apuracao, melhor) {
  return [
    ...apuracao.map((p, k) => ({ embeds: [embedCategoria(p, k, apuracao.length)] })),
    { embeds: [embedSuspense(aw)] },
    { embeds: [embedMelhor(aw, melhor)] },
  ];
}

/** Agrupa cartões em mensagens respeitando os limites do Discord (10 cartões e ~6000 caracteres). */
export function agruparEmbeds(embeds, maxPorMensagem = 10, maxCaracteres = 5500) {
  const tamanho = (e) => (e.title ?? '').length + (e.description ?? '').length + (e.author?.name ?? '').length;
  const grupos = [];
  let atual = [];
  let soma = 0;
  for (const e of embeds) {
    if (atual.length && (atual.length === maxPorMensagem || soma + tamanho(e) > maxCaracteres)) {
      grupos.push(atual);
      atual = [];
      soma = 0;
    }
    atual.push(e);
    soma += tamanho(e);
  }
  if (atual.length) grupos.push(atual);
  return grupos;
}
