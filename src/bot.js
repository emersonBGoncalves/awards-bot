// Lógica do bot: recebe uma interação do Discord e devolve a resposta.
import {
  T, R, mensagem, atualizar, modal, rotulo, campoTexto, campoDoModal, linha, botao, enviarEmOrdem, enviarNoCanal,
} from './discord.js';
import * as db from './db.js';
import {
  OURO, PREMIO_FINAL, escapar, corta, chavePessoa, listasPorCategoria, vincularPorNome, podemVotar, semArroba,
  apurar, melhorAmigo, empatesPendentes,
  embedAbertura, passosRevelacao, resumoMensagens, agruparEmbeds,
} from './resultados.js';
import { paginaVoto, paginaRevisao, paginaConfirmado, primeiraSemVoto } from './votacao.js';
import { CATEGORIAS_MODELO, PREMIO_FINAL_PADRAO } from './modelo.js';

const MAX_CATEGORIAS = 25; // limite de opções de um menu do Discord
const MAX_INDICADOS = 25;
const SITUACAO = { rascunho: '📝 Rascunho', aberto: '🗳️ Votação aberta', encerrado: '🔒 Encerrado' };

const erro = (texto) => mensagem({ content: `⚠️ ${texto}` }, { efemera: true });
const aviso = (texto) => mensagem({ content: texto }, { efemera: true });
const usuario = (i) => i.member?.user ?? i.user;
const exibir = (x) => (x.user_id ? `<@${x.user_id}>` : escapar(x.name));

function organizador(i, aw) {
  const p = BigInt(i.member?.permissions ?? 0);
  return (p & 0x20n) !== 0n || (p & 0x8n) !== 0n || usuario(i)?.id === aw?.created_by;
}

/** Identificador do eleitor guardado no banco: HMAC do ID do Discord, diferente a cada Awards. */
export async function chaveEleitor(segredo, awardId, userId) {
  if (!segredo) throw new Error('O segredo VOTER_SECRET não foi configurado no servidor do bot.');
  const enc = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('HMAC', chave, enc.encode(`${awardId}:${userId}`));
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Ano no horário de Brasília (o Awards de dezembro é do ano que está acabando). */
export const anoAtual = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600 * 1000).getUTCFullYear();

/** Indicados do Awards já com os nomes escritos ligados ao @ de mesmo nome. */
const indicadosDe = async (DB, id) => vincularPorNome(await db.indicados(DB, id));

const SO_INDICADOS = '🎟️ Só os indicados do Awards podem votar. Se você deveria estar na lista, fala com quem organiza.';

const botoesRevelar = (id) =>
  linha(botao('Revelar próximo 🏆', `rev:prox:${id}`, 1), botao('Revelar tudo ⏩', `rev:tudo:${id}`, 2));

export async function tratar(i, env, ctx) {
  if (i.type === T.PING) return { type: R.PONG };
  if (!i.guild_id) return erro('Use o bot dentro de um servidor.');
  if (i.type === T.COMANDO) return comando(i, env, ctx);
  if (i.type === T.AUTOCOMPLETE) return sugerirCategorias(i, env);
  if (i.type === T.COMPONENTE) return componente(i, env, ctx);
  if (i.type === T.MODAL) return modalEnviado(i, env);
  return erro('Não entendi essa interação.');
}

// ---------------------------------------------------------------- comandos

async function comando(i, env, ctx) {
  const sub = i.data.options?.[0];
  const opcoes = Object.fromEntries((sub?.options ?? []).map((o) => [o.name, o.value]));
  const aw = await db.awardAtual(env.DB, i.guild_id);

  if (sub?.name === 'criar') {
    if (aw && aw.status !== 'encerrado')
      return erro(`Já existe o **${escapar(aw.name)}** em andamento (${SITUACAO[aw.status]}). Termine ele ou use \`/awards apagar\`.`);
    const nome = opcoes.nome?.trim() || `Awards ${anoAtual()}`;
    const id = await db.criarAward(env.DB, {
      guild: i.guild_id,
      nome,
      final: opcoes.premio_final?.trim() || PREMIO_FINAL_PADRAO,
      autor: usuario(i).id,
    });
    let copiado;
    if (aw) {
      await db.copiarListas(env.DB, aw.id, id);
      copiado = `\nCopiei as perguntas e os indicados do **${escapar(aw.name)}**: é só ajustar o que mudou.\n`;
    } else {
      await db.substituirCategorias(env.DB, id, CATEGORIAS_MODELO);
      copiado = `\nJá cadastrei as **${CATEGORIAS_MODELO.length} perguntas** de sempre: tire ou ponha outras em \`/awards categorias\`.\n`;
    }
    return aviso(
      `✅ **${escapar(nome)}** criado como rascunho.\n${copiado}\n**Próximos passos**\n` +
        '1. `/awards categorias`: conferir as perguntas (tirar ou pôr, uma por linha)\n' +
        '2. `/awards indicados`: a lista geral de quem pode ser votado (pelo @ ou por nome)\n' +
        '3. `/awards indicados categoria:` se alguma pergunta tiver uma lista diferente\n' +
        '4. `/awards ver`: para conferir\n' +
        '5. `/awards abrir`: no canal onde o botão **Votar** deve aparecer',
    );
  }

  if (!aw) return erro('Ainda não há nenhum Awards neste servidor. Comece com `/awards criar`.');

  switch (sub?.name) {
    case 'categorias': {
      if (aw.status !== 'rascunho') return erro('A votação já foi aberta, então as perguntas não podem mais mudar.');
      const cats = await db.categorias(env.DB, aw.id);
      const texto = (cats.length ? cats.map((c) => c.title) : CATEGORIAS_MODELO).join('\n');
      return modal(`m:cat:${aw.id}`, 'Perguntas do Awards', [
        rotulo(`Uma pergunta por linha (até ${MAX_CATEGORIAS})`, 'O prêmio final é calculado sozinho: não precisa pôr aqui.', campoTexto('texto', { valor: texto })),
      ]);
    }
    case 'indicados':
      return abrirIndicados(env, aw, opcoes.categoria);
    case 'ver':
      return mensagem({ embeds: [await embedVer(env.DB, aw)] }, { efemera: true });
    case 'abrir':
      return abrir(i, env, aw);
    case 'status': {
      const { confirmados, pendentes } = await db.participacao(env.DB, aw.id, aw.round_no);
      const rodada = aw.round_no ? ` (desempate ${aw.round_no})` : '';
      let texto = `**${escapar(aw.name)}** · ${SITUACAO[aw.status]}${rodada}\n✅ **${confirmados}** ${confirmados === 1 ? 'pessoa confirmou' : 'pessoas confirmaram'} os votos`;
      if (pendentes) texto += `\n⏳ **${pendentes}** ${pendentes === 1 ? 'começou e ainda não confirmou' : 'começaram e ainda não confirmaram'}`;
      return aviso(texto);
    }
    case 'encerrar': {
      if (aw.status === 'rascunho') return erro('A votação nem foi aberta ainda.');
      if (aw.status === 'encerrado') return erro('A votação já está encerrada. Para revelar: `/awards revelar`.');
      const { confirmados } = await db.participacao(env.DB, aw.id, aw.round_no);
      const { empates } = await montarRevelacao(env.DB, aw);
      const qual = aw.round_no ? 'O desempate' : `A votação do **${escapar(aw.name)}**`;
      let texto = `🔒 ${qual} foi encerrado com **${confirmados}** ${confirmados === 1 ? 'voto confirmado' : 'votos confirmados'}.`;
      if (empates.length)
        texto +=
          `\n⚖️ Ainda ${empates.length === 1 ? 'há 1 empate' : `há ${empates.length} empates`}${empates[0].category_id === PREMIO_FINAL ? ' (no prêmio final)' : ''}. ` +
          'Para revotar só entre os empatados: `/awards desempate`. Ou deixa empatado mesmo e manda `/awards revelar`. 😄';
      else texto += ' Agora é só esperar a revelação! 🏆';
      const destino = opcoes.canal ?? aw.result_channel;
      const { ok, resposta } = await publicar(i, env, ctx, destino, [{ content: texto }], '🔒 Votação encerrada. O aviso foi');
      if (!ok) return resposta;
      await db.mudarStatus(env.DB, aw.id, 'encerrado');
      if (opcoes.canal) await db.definirCanalResultado(env.DB, aw.id, opcoes.canal);
      return resposta;
    }
    case 'desempate':
      return abrirDesempate(env, aw);
    case 'revelar':
      return iniciarRevelacao(i, env, ctx, aw, opcoes.canal);
    case 'resumo': {
      if (aw.status !== 'encerrado') return erro('O resumo só sai depois que a votação for encerrada.');
      const { resumo } = await montarRevelacao(env.DB, aw);
      const destino = opcoes.canal ?? aw.result_channel;
      return (await publicar(i, env, ctx, destino, resumo.map((content) => ({ content })), '📜 O resumo foi')).resposta;
    }
    case 'apagar': {
      // Escolhido na lista (autocompletar) ou, sem escolha, o Awards mais recente.
      let alvo = aw;
      if (opcoes.awards) {
        alvo = await db.awardPorId(env.DB, Number(opcoes.awards));
        if (!alvo || alvo.guild_id !== i.guild_id) return erro('Não achei esse Awards. Escolha um da lista que aparece ao digitar.');
      }
      const [{ confirmados }, cats] = await Promise.all([db.participacao(env.DB, alvo.id), db.categorias(env.DB, alvo.id)]);
      return mensagem(
        {
          content:
            `🗑️ Apagar o **${escapar(alvo.name)}** (${SITUACAO[alvo.status]}, ${cats.length} perguntas, ${confirmados} ${confirmados === 1 ? 'voto' : 'votos'})?\n` +
            'Perguntas, indicados e votos somem **para sempre**. Se não for isso, é só ignorar esta mensagem.',
          components: [linha(botao('Apagar de vez', `apagar:${alvo.id}`, 4))],
        },
        { efemera: true },
      );
    }
  }
  return erro('Comando desconhecido.');
}

/**
 * Publica mensagens no canal de destino. No próprio canal do comando, responde normalmente;
 * em outro canal, posta em nome do bot e responde só para quem usou o comando.
 */
async function publicar(i, env, ctx, destino, mensagens, oQue = '✅ A mensagem foi') {
  const [primeira, ...resto] = mensagens;
  if (!destino || destino === i.channel_id) {
    if (resto.length) ctx.waitUntil(enviarEmOrdem(i.application_id, i.token, resto));
    return { ok: true, resposta: mensagem(primeira) };
  }
  const r = await enviarNoCanal(env.DISCORD_TOKEN, destino, primeira);
  if (!r.ok) return { ok: false, resposta: erro(problemaNoCanal(r.status, destino)) };
  if (resto.length)
    ctx.waitUntil(
      (async () => {
        for (const m of resto) await enviarNoCanal(env.DISCORD_TOKEN, destino, m);
      })(),
    );
  return { ok: true, resposta: aviso(`${oQue} para <#${destino}>.`) };
}

function problemaNoCanal(status, canal) {
  if (status === 0) return 'O bot está sem o token configurado, então só consegue responder no canal onde o comando foi usado.';
  if (status === 403 || status === 404)
    return `Não consigo escrever em <#${canal}>. Confira se o bot está no servidor e se pode ver o canal, enviar mensagens e inserir links lá.`;
  return `O Discord recusou a mensagem em <#${canal}> (erro ${status}).`;
}

/** Autocompletar da opção "categoria" do /awards indicados. */
async function sugerirCategorias(i, env) {
  const digitado = String(i.data.options?.[0]?.options?.find((o) => o.focused)?.value ?? '').toLocaleLowerCase('pt-BR');
  if (i.data.options?.[0]?.name === 'apagar') {
    // Lista os Awards do servidor, do mais novo para o mais antigo.
    const todos = await db.awardsDoServidor(env.DB, i.guild_id);
    const choices = todos
      .map((a) => ({ name: corta(`${a.name} · ${SITUACAO[a.status]}`, 100), value: String(a.id) }))
      .filter((c) => c.name.toLocaleLowerCase('pt-BR').includes(digitado))
      .slice(0, 25);
    return { type: R.SUGESTOES, data: { choices } };
  }
  const aw = await db.awardAtual(env.DB, i.guild_id);
  const cats = aw ? await db.categorias(env.DB, aw.id) : [];
  const choices = cats
    .map((c, k) => ({ name: corta(`${k + 1}. ${c.title}`, 100), value: String(c.id) }))
    .filter((c) => c.name.toLocaleLowerCase('pt-BR').includes(digitado))
    .slice(0, 25);
  return { type: R.SUGESTOES, data: { choices } };
}

async function abrirIndicados(env, aw, categoriaEscolhida) {
  if (aw.status !== 'rascunho') return erro('A votação já foi aberta, então os indicados não podem mais mudar.');
  const [cats, inds] = await Promise.all([db.categorias(env.DB, aw.id), db.indicados(env.DB, aw.id)]);
  const gerais = inds.filter((x) => x.category_id == null);
  let cat = null;
  if (categoriaEscolhida) {
    cat = cats.find((c) => String(c.id) === String(categoriaEscolhida));
    if (!cat) return erro('Não achei essa pergunta. Escolha uma da lista que aparece ao digitar.');
  }
  const proprios = cat ? inds.filter((x) => x.category_id === cat.id) : [];
  const lista = cat && proprios.length ? proprios : gerais;

  const pessoas = { type: 5, custom_id: 'pessoas', min_values: 0, max_values: MAX_INDICADOS, required: false };
  const marcadas = lista.filter((x) => x.user_id);
  if (marcadas.length) pessoas.default_values = marcadas.map((x) => ({ id: x.user_id, type: 'user' }));
  const nomes = lista.filter((x) => !x.user_id).map((x) => x.name);

  return modal(cat ? `m:ind:${aw.id}:${cat.id}` : `m:ind:${aw.id}:g`, cat ? `Indicados: ${cat.title}` : 'Indicados (lista geral)', [
    rotulo(
      'Pessoas do servidor (pelo @)',
      cat ? 'Lista só desta pergunta. Igual à geral = volta a usar a geral.' : 'Vale para todas as perguntas sem lista própria.',
      pessoas,
    ),
    rotulo(
      'Outros nomes, um por linha',
      'Apelidos ou quem não está no servidor. Pode deixar vazio.',
      campoTexto('nomes', { valor: nomes.join('\n'), placeholder: 'Fulano\nCiclano (apelido)', obrigatorio: false, max: 2000 }),
    ),
  ]);
}

async function embedVer(DB, aw) {
  const [cats, inds, part] = await Promise.all([db.categorias(DB, aw.id), indicadosDe(DB, aw.id), db.participacao(DB, aw.id)]);
  const gerais = inds.filter((x) => x.category_id == null);
  const sem = semArroba(listasPorCategoria(cats, inds));
  const lista = cats
    .map((c, k) => {
      const proprios = inds.filter((x) => x.category_id === c.id);
      return `${k + 1}. ${escapar(c.title)}${proprios.length ? `\n  ↳ *lista própria:* ${proprios.map(exibir).join(' · ')}` : ''}`;
    })
    .join('\n');
  return {
    color: OURO,
    title: `📋 ${corta(aw.name, 240)}`,
    description: corta(
      `**Perguntas (${cats.length})**\n${lista || '*nenhuma ainda: use `/awards categorias`*'}\n+ prêmio final: **${escapar(aw.final_title)}**`,
      4000,
    ),
    fields: [
      {
        name: `Indicados da lista geral (${gerais.length})`,
        value: corta(gerais.map(exibir).join(' · ') || '*nenhum ainda: use `/awards indicados`*', 1024),
      },
      ...(sem.length
        ? [{ name: '⚠️ Sem @: não vão poder votar', value: corta(sem.map(escapar).join(' · '), 1024) }]
        : []),
      { name: 'Situação', value: SITUACAO[aw.status], inline: true },
      { name: 'Votos confirmados', value: String(part.confirmados), inline: true },
    ],
  };
}

async function abrir(i, env, aw) {
  if (aw.status === 'encerrado') return erro('Essa votação já foi encerrada.');
  const [cats, inds] = await Promise.all([db.categorias(env.DB, aw.id), indicadosDe(env.DB, aw.id)]);
  if (!cats.length) return erro('Faltam as perguntas: use `/awards categorias`.');
  const listas = listasPorCategoria(cats, inds);
  const vazia = cats.find((c) => !listas.get(c.id).length);
  if (vazia) return erro(`A pergunta **${escapar(vazia.title)}** está sem indicados. Use \`/awards indicados\`.`);
  if (!podemVotar(listas).size)
    return erro('Só os indicados marcados pelo **@** podem votar, e ainda não há nenhum. Marque as pessoas em `/awards indicados`.');
  // Todos os indicados de todas as perguntas, sem repetir a mesma pessoa.
  const unicos = new Map();
  for (const x of [...listas.values()].flat()) if (!unicos.has(chavePessoa(x))) unicos.set(chavePessoa(x), x);
  const participantes = [...unicos.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const pessoas = participantes.length;
  await db.mudarStatus(env.DB, aw.id, 'aberto', i.channel_id ?? null);
  return mensagem({
    embeds: [
      {
        color: OURO,
        title: `🗳️ ${corta(aw.name, 240)}: votação aberta!`,
        description:
          `São **${cats.length} perguntas** e **${pessoas} indicados**. Em cada pergunta você escolhe **1 pessoa**.\n\n` +
          '🔒 **O voto é secreto:** as telas de votação só aparecem para você, e o bot não guarda quem votou em quem.\n' +
          '🎟️ **Só os indicados podem votar.**\n\n' +
          'Clique em **Votar** para começar. Dá para mudar o voto até a votação fechar.' +
          `\n\n**👥 Indicados (${pessoas})**\n${participantes.map(exibir).join(' · ')}`,
      },
    ],
    components: [linha(botao('🗳️ Votar', `votar:${aw.id}`, 1))],
  });
}

// ---------------------------------------------------------------- modais

function linhasUnicas(texto) {
  const vistos = new Set();
  return String(texto ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !vistos.has(l.toLocaleLowerCase('pt-BR')) && vistos.add(l.toLocaleLowerCase('pt-BR')));
}

async function modalEnviado(i, env) {
  const [, tipo, idTexto, alvo] = i.data.custom_id.split(':');
  const aw = await db.awardPorId(env.DB, Number(idTexto));
  if (!aw || aw.guild_id !== i.guild_id) return erro('Awards não encontrado.');
  if (aw.status !== 'rascunho') return erro('A votação já foi aberta; não dá mais para mudar.');

  if (tipo === 'cat') {
    const linhas = linhasUnicas(campoDoModal(i.data.components, 'texto')?.value);
    if (!linhas.length) return erro('Mande pelo menos 1 pergunta.');
    if (linhas.length > MAX_CATEGORIAS) return erro(`São ${linhas.length} perguntas; o máximo é ${MAX_CATEGORIAS}.`);
    if (linhas.some((l) => l.length > 200)) return erro('Cada pergunta pode ter até 200 caracteres.');
    await db.substituirCategorias(env.DB, aw.id, linhas);
    return aviso(`✅ **${linhas.length}** perguntas salvas, mais o prêmio final (**${escapar(aw.final_title)}**). Confira com \`/awards ver\`.`);
  }

  if (tipo === 'ind') {
    const resolvidos = i.data.resolved ?? {};
    const pessoas = (campoDoModal(i.data.components, 'pessoas')?.values ?? [])
      .map((id) => {
        const u = resolvidos.users?.[id] ?? {};
        const m = resolvidos.members?.[id] ?? {};
        return { user_id: id, name: m.nick || u.global_name || u.username || `usuário ${id}`, bot: !!u.bot };
      })
      .filter((p) => !p.bot);
    const jaTem = new Set(pessoas.map((p) => p.name.toLocaleLowerCase('pt-BR')));
    const escritos = linhasUnicas(campoDoModal(i.data.components, 'nomes')?.value)
      .filter((n) => !jaTem.has(n.toLocaleLowerCase('pt-BR')))
      .map((name) => ({ name, user_id: null }));
    const lista = [...pessoas, ...escritos].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    if (!lista.length) return erro('Escolha alguém pelo @ ou escreva pelo menos 1 nome.');
    if (lista.length > MAX_INDICADOS) return erro(`São ${lista.length} indicados; o máximo é ${MAX_INDICADOS} (limite do menu do Discord).`);
    if (lista.some((x) => x.name.length > 80)) return erro('Cada nome pode ter até 80 caracteres.');

    const nomes = lista.map(exibir).join(' · ');
    // Depois de salvar, avisa quem ficou sem @ (e por isso não vai poder votar).
    const semVoto = async () => {
      const [cats, todos] = await Promise.all([db.categorias(env.DB, aw.id), indicadosDe(env.DB, aw.id)]);
      const sem = semArroba(listasPorCategoria(cats, todos));
      return sem.length
        ? `\n\n⚠️ **Sem @, não vão poder votar:** ${sem.map(escapar).join(' · ')}\n` +
            'Para votar, a pessoa tem que estar marcada pelo @ (um nome escrito igual ao apelido de alguém marcado já conta como ela).'
        : '';
    };
    if (alvo === 'g') {
      await db.substituirIndicados(env.DB, aw.id, null, lista);
      return aviso(`✅ Lista geral com **${lista.length}** indicados: ${nomes}${await semVoto()}`);
    }
    const cats = await db.categorias(env.DB, aw.id);
    const cat = cats.find((c) => String(c.id) === alvo);
    if (!cat) return erro('Essa pergunta não existe mais.');
    const gerais = (await db.indicados(env.DB, aw.id)).filter((x) => x.category_id == null);
    const mesma = (a, b) => a.length === b.length && a.map(chavePessoa).sort().join('|') === b.map(chavePessoa).sort().join('|');
    if (mesma(lista, gerais)) {
      await db.substituirIndicados(env.DB, aw.id, cat.id, []);
      return aviso(`✅ **${escapar(cat.title)}** voltou a usar a lista geral.${await semVoto()}`);
    }
    await db.substituirIndicados(env.DB, aw.id, cat.id, lista);
    return aviso(`✅ **${escapar(cat.title)}** agora tem lista própria com **${lista.length}** indicados: ${nomes}${await semVoto()}`);
  }
  return erro('Formulário desconhecido.');
}

// ---------------------------------------------------------------- botões e menus

async function componente(i, env, ctx) {
  const partes = i.data.custom_id.split(':');
  const acao = partes[0];
  if (acao === 'rev') return revelar(i, env, ctx, partes[1], Number(partes[2]));
  if (acao === 'apagar') {
    const aw = await db.awardPorId(env.DB, Number(partes[1]));
    if (!aw || aw.guild_id !== i.guild_id) return atualizar({ content: 'Esse Awards já não existe.', components: [] });
    if (!organizador(i, aw)) return erro('Só quem organiza pode apagar.');
    await db.apagar(env.DB, aw.id);
    return atualizar({ content: `🗑️ **${escapar(aw.name)}** apagado.`, components: [] });
  }
  return votar(i, env, acao, partes);
}

async function votar(i, env, acao, partes) {
  const aw = await db.awardPorId(env.DB, Number(partes[1]));
  const naTelaDeVoto = acao !== 'votar'; // os outros botões ficam na mensagem efêmera, que é atualizada
  if (!aw || aw.guild_id !== i.guild_id) return erro('Esse Awards não existe mais.');
  if (aw.status !== 'aberto') {
    const texto = aw.status === 'encerrado' ? '🔒 A votação já foi encerrada.' : 'A votação ainda não abriu.';
    return naTelaDeVoto ? atualizar({ content: texto, embeds: [], components: [] }) : erro(texto);
  }

  const rodada = aw.round_no;
  const eleitor = await chaveEleitor(env.VOTER_SECRET, aw.id, usuario(i).id);
  const [todasCats, inds, votos, confirmado, desempates] = await Promise.all([
    db.categorias(env.DB, aw.id),
    indicadosDe(env.DB, aw.id),
    db.votosDoEleitor(env.DB, aw.id, rodada, eleitor),
    db.confirmou(env.DB, aw.id, rodada, eleitor),
    rodada ? db.rodadas(env.DB, aw.id) : [],
  ]);
  const porId = new Map(inds.map((x) => [x.id, x]));
  let cats = todasCats;
  let listas = listasPorCategoria(todasCats, inds);
  // Só vota quem é indicado (pelo @) em alguma pergunta, inclusive no desempate.
  if (!podemVotar(listas).has(usuario(i).id))
    return naTelaDeVoto ? atualizar({ content: SO_INDICADOS, embeds: [], components: [] }) : erro(SO_INDICADOS);
  let tituloTela = aw;
  if (rodada) {
    // No desempate, só as perguntas empatadas e só os empatados.
    const itens = desempates.filter((r) => r.round_no === rodada);
    cats = itens.map((it) => ({
      id: it.category_id,
      title: it.category_id === PREMIO_FINAL ? aw.final_title : (todasCats.find((c) => c.id === it.category_id)?.title ?? '?'),
    }));
    listas = new Map(itens.map((it) => [it.category_id, it.options.map((id) => porId.get(id)).filter(Boolean)]));
    tituloTela = { ...aw, name: `⚖️ Desempate · ${aw.name}` };
  }
  const tela = (idx) =>
    idx >= cats.length || idx < 0 || !Number.isInteger(idx)
      ? paginaRevisao(tituloTela, cats, porId, votos, confirmado)
      : paginaVoto(tituloTela, cats, listas, porId, votos, idx);

  switch (acao) {
    case 'votar':
      return mensagem(tela(confirmado ? cats.length : primeiraSemVoto(cats, votos)), { efemera: true });
    case 'v': {
      const idx = Number(partes[2]);
      const cat = cats[idx];
      const escolhido = Number(i.data.values?.[0]);
      if (!cat || !listas.get(cat.id).some((x) => x.id === escolhido)) return atualizar(tela(idx));
      await db.salvarVoto(env.DB, aw.id, rodada, eleitor, cat.id, escolhido);
      votos.set(cat.id, escolhido);
      // Quem já confirmou e está só mudando um voto volta para a revisão; senão segue para a próxima.
      return atualizar(tela(confirmado ? cats.length : idx + 1 < cats.length ? idx + 1 : cats.length));
    }
    case 'n':
      return atualizar(tela(Number(partes[2])));
    case 'ir':
      return atualizar(tela(Number(i.data.values?.[0])));
    case 'r':
      return atualizar(tela(cats.length));
    case 'ok':
      await db.confirmar(env.DB, aw.id, rodada, eleitor);
      return atualizar(paginaConfirmado(tituloTela, cats, votos));
  }
  return erro('Botão desconhecido.');
}

// ---------------------------------------------------------------- revelação

async function montarRevelacao(DB, aw) {
  const [cats, inds, contagens, rodadas] = await Promise.all([
    db.categorias(DB, aw.id),
    indicadosDe(DB, aw.id),
    db.contagens(DB, aw.id),
    db.rodadas(DB, aw.id),
  ]);
  const apuracao = apurar(cats, inds, contagens, rodadas);
  const melhor = melhorAmigo(apuracao, { inds, contagens, rodadas });
  return {
    passos: passosRevelacao(aw, apuracao, melhor),
    resumo: resumoMensagens(aw, apuracao, melhor),
    empates: empatesPendentes(apuracao, melhor),
    nCategorias: cats.length,
  };
}

async function abrirDesempate(env, aw) {
  if (aw.status === 'rascunho') return erro('A votação nem foi aberta ainda.');
  if (aw.status === 'aberto')
    return erro(aw.round_no ? 'Já tem um desempate aberto. Feche com `/awards encerrar`.' : 'Primeiro feche a votação com `/awards encerrar`.');
  if (aw.reveal_pos > 0) return erro('A revelação já começou; agora não dá mais para desempatar.');
  const { empates } = await montarRevelacao(env.DB, aw);
  if (!empates.length) return erro('Não há nenhum empate para desempatar! 🎉 Pode mandar `/awards revelar`.');

  const rodada = aw.round_no + 1;
  await db.abrirDesempate(
    env.DB,
    aw.id,
    rodada,
    empates.map((e) => ({ category_id: e.category_id, options: e.empatados.map((x) => x.id) })),
  );
  const nome = (x) => (x.user_id ? `<@${x.user_id}>` : escapar(x.nome));
  const lista = empates
    .map((e) => `**${escapar(e.titulo ?? aw.final_title)}**\n↳ ${e.empatados.map(nome).join(' x ')}`)
    .join('\n');
  return mensagem({
    embeds: [
      {
        color: OURO,
        title: `⚖️ ${corta(aw.name, 230)}: desempate!`,
        description: corta(
          `${empates.length === 1 ? 'Deu empate e vamos' : `Deu empate em ${empates.length} perguntas e vamos`} revotar **só entre os empatados**:\n\n${lista}\n\n` +
            '🔒 O voto continua secreto. Quem organiza fecha com `/awards encerrar`.',
          4000,
        ),
      },
    ],
    components: [linha(botao('⚖️ Votar no desempate', `votar:${aw.id}`, 1))],
  });
}

async function iniciarRevelacao(i, env, ctx, aw, canalEscolhido) {
  if (aw.status === 'rascunho') return erro('A votação nem foi aberta ainda.');
  const [{ passos, nCategorias }, { confirmados }] = await Promise.all([montarRevelacao(env.DB, aw), db.participacao(env.DB, aw.id, 0)]);
  if (aw.reveal_pos >= passos.length) return erro('Todos os prêmios já foram revelados. Para o texto completo: `/awards resumo`.');
  const destino = canalEscolhido ?? aw.result_channel;
  const { ok, resposta } = await publicar(
    i,
    env,
    ctx,
    destino,
    [{ embeds: [embedAbertura(aw, confirmados, nCategorias, Math.min(aw.reveal_pos, nCategorias))], components: [botoesRevelar(aw.id)] }],
    '🏆 A revelação começou: os botões estão',
  );
  if (!ok) return resposta;
  if (aw.status === 'aberto') await db.mudarStatus(env.DB, aw.id, 'encerrado'); // revelar já fecha a votação
  if (canalEscolhido) await db.definirCanalResultado(env.DB, aw.id, canalEscolhido);
  return resposta;
}

async function revelar(i, env, ctx, modo, id) {
  const aw = await db.awardPorId(env.DB, id);
  if (!aw || aw.guild_id !== i.guild_id) return atualizar({ components: [] });
  if (!organizador(i, aw)) return erro('Só quem organiza pode revelar os prêmios. Segura a ansiedade aí! 😅');
  const { passos, resumo } = await montarRevelacao(env.DB, aw);
  const de = aw.reveal_pos;
  if (de >= passos.length) return atualizar({ components: [] });
  const para = modo === 'tudo' ? passos.length : de + 1;
  if (!(await db.avancarRevelacao(env.DB, aw.id, de, para))) return { type: R.ATUALIZAR_DEPOIS }; // clique duplo
  const fim = para >= passos.length;

  const mensagens =
    modo === 'tudo'
      ? agruparEmbeds(passos.slice(de).flatMap((p) => p.embeds)).map((embeds) => ({ embeds }))
      : [{ ...passos[de], components: fim ? [] : [botoesRevelar(aw.id)] }];
  if (fim) mensagens.push(...resumo.map((content) => ({ content })));

  // Tira os botões da mensagem clicada e manda o próximo prêmio numa mensagem nova, com os botões.
  ctx.waitUntil(enviarEmOrdem(i.application_id, i.token, mensagens));
  return atualizar({ components: [] });
}
