// Apuração e montagem das mensagens de resultado. Funções puras, sem banco nem rede.

export const OURO = 0xf1c40f;
const ROXO = 0x9b59b6;
const ESCURO = 0x2b2d31;
const MEDALHAS = ['🥇', '🥈', '🥉'];
export const PREMIO_FINAL = 0; // category_id usado para o prêmio final nas rodadas de desempate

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

/** A mesma pessoa pode aparecer em listas diferentes: pelo @ ela é a mesma conta; escrita à mão, o mesmo nome. */
export const chavePessoa = (x) => (x.user_id ? `u:${x.user_id}` : `n:${x.name.trim().toLocaleLowerCase('pt-BR')}`);

/** Nome para o resumo em texto: a menção (@) de quem foi escolhido pelo @, ou o nome escrito. */
const nomeResumo = (x) => (x.user_id ? `<@${x.user_id}>` : escapar(x.nome));
const mencoes = (lista) =>
  lista
    .filter((x) => x.user_id)
    .map((x) => `<@${x.user_id}>`)
    .join(' ');

const normal = (t) => t.trim().toLocaleLowerCase('pt-BR');

/**
 * Nome escrito à mão igual ao apelido de alguém escolhido pelo @ no mesmo Awards é a mesma pessoa:
 * a linha ganha o user_id dela (para votar, somar prêmios e aparecer como menção).
 */
export function vincularPorNome(inds) {
  const porNome = new Map();
  for (const x of inds) if (x.user_id) porNome.set(normal(x.name), x.user_id);
  return inds.map((x) => (x.user_id ? x : { ...x, user_id: porNome.get(normal(x.name)) ?? null }));
}

/** Quem pode votar: as contas (@) de todos os indicados que aparecem em alguma pergunta. */
export function podemVotar(listas) {
  return new Set([...listas.values()].flat().map((x) => x.user_id).filter(Boolean));
}

/** Indicados sem @ (não dá para saber quem são no Discord, então não votam), sem repetir. */
export function semArroba(listas) {
  return [...new Map([...listas.values()].flat().filter((x) => !x.user_id).map((x) => [normal(x.name), x.name])).values()];
}

/** Lista de indicados de cada pergunta: a lista própria, se tiver, senão a lista geral. */
export function listasPorCategoria(cats, inds) {
  const gerais = inds.filter((x) => x.category_id == null);
  return new Map(
    cats.map((c) => {
      const proprios = inds.filter((x) => x.category_id === c.id);
      return [c.id, proprios.length ? proprios : gerais];
    }),
  );
}

const pessoa = (x, votos) => ({ id: x.id, chave: chavePessoa(x), nome: x.name, user_id: x.user_id ?? null, votos });
const porVotos = (a, b) => b.votos - a.votos || ordemNome(a, b);
const doRound = (contagens, rodada, categoria) =>
  contagens.filter((r) => Number(r.round_no ?? 0) === rodada && r.category_id === categoria);

/** Placar de uma rodada de desempate, com todos os empatados (até quem ficou com 0). */
function placarDesempate(rodada, contagens, porId) {
  const votos = doRound(contagens, rodada.round_no, rodada.category_id);
  return rodada.options
    .filter((id) => porId.has(id))
    .map((id) => pessoa(porId.get(id), votos.filter((r) => r.nominee_id === id).reduce((s, r) => s + Number(r.n), 0)))
    .sort(porVotos);
}

/** Aplica as rodadas de desempate de uma pergunta, em ordem; uma rodada sem voto nenhum não muda nada. */
function aplicarDesempates(resultado, categoria, rodadas, contagens, porId) {
  for (const rodada of rodadas.filter((r) => r.category_id === categoria)) {
    const placar = placarDesempate(rodada, contagens, porId);
    const topo = placar[0]?.votos ?? 0;
    if (!topo) continue;
    resultado.desempate = { rodada: rodada.round_no, placar };
    resultado.vencedores = placar.filter((p) => p.votos === topo);
  }
}

export function apurar(cats, inds, contagens, rodadas = []) {
  const porId = new Map(inds.map((x) => [x.id, x]));
  return cats.map((c) => {
    const ranking = doRound(contagens, 0, c.id)
      .filter((r) => porId.has(r.nominee_id))
      .map((r) => pessoa(porId.get(r.nominee_id), Number(r.n)))
      .sort(porVotos);
    const votos = ranking[0]?.votos ?? 0;
    const resultado = { categoria: c.id, titulo: c.title, ranking, votos, vencedores: votos ? ranking.filter((r) => r.votos === votos) : [] };
    aplicarDesempates(resultado, c.id, rodadas, contagens, porId);
    return resultado;
  });
}

/**
 * O prêmio final vai para quem ganhou mais perguntas; empate numa pergunta conta para todos os empatados.
 * Se o prêmio final empatar, vale o desempate dele (category_id 0), quando houver.
 */
export function melhorAmigo(apuracao, { inds = [], contagens = [], rodadas = [] } = {}) {
  const placar = new Map();
  for (const p of apuracao)
    for (const v of p.vencedores) {
      const atual = placar.get(v.chave) ?? { id: v.id, chave: v.chave, nome: v.nome, user_id: v.user_id, premios: 0 };
      atual.premios++;
      placar.set(v.chave, atual);
    }
  const ranking = [...placar.values()].sort((a, b) => b.premios - a.premios || ordemNome(a, b));
  const premios = ranking[0]?.premios ?? 0;
  const resultado = { ranking, premios, vencedores: premios ? ranking.filter((r) => r.premios === premios) : [] };

  const porId = new Map(inds.map((x) => [x.id, x]));
  for (const rodada of rodadas.filter((r) => r.category_id === PREMIO_FINAL)) {
    const votos = placarDesempate(rodada, contagens, porId);
    const topo = votos[0]?.votos ?? 0;
    if (!topo) continue;
    const ganharam = new Set(votos.filter((v) => v.votos === topo).map((v) => v.chave));
    resultado.desempate = { rodada: rodada.round_no, placar: votos };
    resultado.vencedores = ranking.filter((r) => ganharam.has(r.chave));
  }
  return resultado;
}

/** Perguntas (ou o prêmio final) que ainda estão empatadas e podem ir para uma nova rodada. */
export function empatesPendentes(apuracao, melhor) {
  const itens = apuracao
    .filter((p) => p.vencedores.length > 1)
    .map((p) => ({ category_id: p.categoria, titulo: p.titulo, empatados: p.vencedores }));
  // O prêmio final só desempata depois que as perguntas pararem de empatar, porque elas mudam a contagem.
  if (!itens.length && melhor.vencedores.length > 1)
    itens.push({ category_id: PREMIO_FINAL, titulo: null, empatados: melhor.vencedores });
  return itens;
}

const placarTexto = (placar, nome = (p) => escapar(p.nome)) => placar.map((p) => `${nome(p)} ${p.votos}`).join(' x ');

// ---------- Formato clássico (igual ao que vocês postavam), usado no resumo para guardar ----------

function linhaClassica(titulo, r, valor, um, varios) {
  const t = `***'${escapar(titulo)}'***`;
  const { vencedores, desempate } = r;
  if (!vencedores.length) return `O prêmio de ${t} não teve vencedor`;
  const nomes = vencedores.map(nomeResumo).join(' / ');
  const unidade = valor === 1 ? um : varios;
  const extra = desempate ? ` - Desempate - **${desempate.placar.map((p) => p.votos).join(' x ')}**` : '';
  if (vencedores.length === 1) return `O prêmio de ${t} foi para: 🏆 ***${nomes}*** com **${valor}** ${unidade}${extra}`;
  return `O prêmio de ${t} foi para: 🏆 ***${nomes}*** - Empate - **${vencedores.map(() => valor).join(' / ')}** ${unidade}${extra}`;
}

export function linhasClassicas(aw, apuracao, melhor) {
  return [
    'Resultados',
    ...apuracao.map((p) => linhaClassica(p.titulo, p, p.votos, 'voto', 'votos')),
    'E...',
    linhaClassica(aw.final_title, melhor, melhor.premios, 'prêmio', 'prêmios'),
  ];
}

/** Resumo completo em texto, dividido em mensagens de até ~1900 caracteres (o limite do Discord é 2000). */
export function resumoMensagens(aw, apuracao, melhor, limite = 1900) {
  const linhas = [`📜 **${escapar(aw.name)}: resultado completo**`, '', ...linhasClassicas(aw, apuracao, melhor)];
  const mensagens = [];
  let atual = '';
  for (const l of linhas.map((l) => corta(l, limite))) {
    if (atual && atual.length + 1 + l.length > limite) {
      mensagens.push(atual);
      atual = l;
    } else atual = atual ? `${atual}\n${l}` : l || '​';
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
