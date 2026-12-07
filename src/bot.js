// Lógica do bot: recebe uma interação do Discord e devolve a resposta.
import { T, R, mensagem, atualizar, modal, rotulo, campoTexto, campoDoModal, linha, botao, enviarEmOrdem, enviarNoCanal } from './discord.js';
import * as db from './db.js';
import {
  OURO, escapar, corta, apurar, melhorAmigo, empatesPendentes,
  embedAbertura, passosRevelacao, resumoMensagens, agruparEmbeds,
} from './resultados.js';
import { paginaVoto, paginaRevisao, paginaConfirmado, primeiraSemVoto } from './votacao.js';
import { CATEGORIAS_MODELO, PREMIO_FINAL_PADRAO } from './modelo.js';

const MAX_CATEGORIAS = 25; // limite de opções de um menu do Discord
const SITUACAO = { rascunho: '📝 Rascunho', aberto: '🗳️ Votação aberta', encerrado: '🔒 Encerrado' };

const erro = (texto) => mensagem({ content: `⚠️ ${texto}` }, { efemera: true });
const aviso = (texto) => mensagem({ content: texto }, { efemera: true });
const usuario = (i) => i.member?.user ?? i.user;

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

const botoesRevelar = (id) =>
  linha(botao('Revelar próximo 🏆', `rev:prox:${id}`, 1), botao('Revelar tudo ⏩', `rev:tudo:${id}`, 2));

export async function tratar(i, env, ctx) {
  if (i.type === T.PING) return { type: R.PONG };
  if (!i.guild_id) return erro('Use o bot dentro de um servidor.');
  if (i.type === T.COMANDO) return comando(i, env, ctx);
  if (i.type === T.AUTOCOMPLETE) return sugerirAwards(i, env);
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
      await db.copiarPerguntas(env.DB, aw.id, id);
      copiado = `\nCopiei as perguntas do **${escapar(aw.name)}**: é só ajustar o que mudou.\n`;
    } else {
      await db.substituirCategorias(env.DB, id, CATEGORIAS_MODELO);
      copiado = `\nJá cadastrei as **${CATEGORIAS_MODELO.length} perguntas** de sempre: tire ou ponha outras em \`/awards categorias\`.\n`;
    }
    return aviso(
      `✅ **${escapar(nome)}** criado como rascunho.\n${copiado}\n**Próximos passos**\n` +
        '1. `/awards categorias`: conferir as perguntas (tirar ou pôr, uma por linha)\n' +
        '2. `/awards ver`: para conferir\n' +
        '3. `/awards abrir`: no canal onde o botão **Votar** deve aparecer\n\n' +
        'Na votação, cada pessoa escolhe **1 pessoa do servidor pelo @** em cada pergunta.',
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
      if (aw.status === 'encerrado') return erro('A votação já está encerrada. Os prêmios saem pelos botões **Revelar** da mensagem do encerramento.');
      const { confirmados } = await db.participacao(env.DB, aw.id, aw.round_no);
      const [{ empates, nCategorias }, { confirmados: eleitores }] = await Promise.all([
        montarRevelacao(env.DB, aw),
        db.participacao(env.DB, aw.id, 0),
      ]);
      const qual = aw.round_no ? 'O desempate' : `A votação do **${escapar(aw.name)}**`;
      let texto = `🔒 ${qual} foi encerrado com **${confirmados}** ${confirmados === 1 ? 'voto confirmado' : 'votos confirmados'}.`;
      const destino = opcoes.canal ?? aw.result_channel;
      if (empates.length) {
        // Com empate, quem organiza escolhe: nova votação só entre os empatados ou revelar assim mesmo.
        // A pergunta fica aqui no canal do comando; a revelação vai para o canal de destino.
        await db.mudarStatus(env.DB, aw.id, 'encerrado');
        if (opcoes.canal) await db.definirCanalResultado(env.DB, aw.id, opcoes.canal);
        const onde =
          empates.length === 1 ? 'em **1 pergunta**' : `em **${empates.length} perguntas**`;
        return mensagem({
          content:
            `${texto}\n\n⚖️ Deu empate ${onde}. Desempatar antes, com uma nova votação só entre os empatados, ou revelar assim mesmo?\n` +
            '*Só quem organiza pode escolher.*',
          components: [linha(botao('⚖️ Desempatar', `fim:des:${aw.id}`, 1), botao('🏆 Revelar assim mesmo', `fim:rev:${aw.id}`, 2))],
        });
      }
      texto += ' Agora é só esperar a revelação! 🏆';
      // Os botões da revelação já saem junto com o aviso.
      const abertura = { embeds: [embedAbertura(aw, eleitores, nCategorias, 0)], components: [botoesRevelar(aw.id)] };
      const { ok, resposta } = await publicar(i, env, ctx, destino, [{ content: texto }, abertura], '🔒 Votação encerrada. O aviso e os botões da revelação foram');
      if (!ok) return resposta;
      await db.mudarStatus(env.DB, aw.id, 'encerrado');
      if (opcoes.canal) await db.definirCanalResultado(env.DB, aw.id, opcoes.canal);
      return resposta;
    }
    case 'desempate':
      return abrirDesempate(env, aw);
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
            'Perguntas e votos somem **para sempre**. Se não for isso, é só ignorar esta mensagem.',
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

/** Autocompletar do /awards apagar: os Awards do servidor, do mais novo para o mais antigo. */
async function sugerirAwards(i, env) {
  const digitado = String(i.data.options?.[0]?.options?.find((o) => o.focused)?.value ?? '').toLocaleLowerCase('pt-BR');
  const todos = await db.awardsDoServidor(env.DB, i.guild_id);
  const choices = todos
    .map((a) => ({ name: corta(`${a.name} · ${SITUACAO[a.status]}`, 100), value: String(a.id) }))
    .filter((c) => c.name.toLocaleLowerCase('pt-BR').includes(digitado))
    .slice(0, 25);
  return { type: R.SUGESTOES, data: { choices } };
}

async function embedVer(DB, aw) {
  const [cats, part] = await Promise.all([db.categorias(DB, aw.id), db.participacao(DB, aw.id)]);
  const lista = cats.map((c, k) => `${k + 1}. ${escapar(c.title)}`).join('\n');
  return {
    color: OURO,
    title: `📋 ${corta(aw.name, 240)}`,
    description: corta(
      `**Perguntas (${cats.length})**\n${lista || '*nenhuma ainda: use `/awards categorias`*'}\n+ prêmio final: **${escapar(aw.final_title)}**\n\n` +
        'Na votação, cada pessoa escolhe **1 pessoa do servidor pelo @** em cada pergunta.',
      4000,
    ),
    fields: [
      { name: 'Situação', value: SITUACAO[aw.status], inline: true },
      { name: 'Votos confirmados', value: String(part.confirmados), inline: true },
    ],
  };
}

async function abrir(i, env, aw) {
  if (aw.status === 'encerrado') return erro('Essa votação já foi encerrada.');
  const cats = await db.categorias(env.DB, aw.id);
  if (!cats.length) return erro('Faltam as perguntas: use `/awards categorias`.');
  await db.mudarStatus(env.DB, aw.id, 'aberto', i.channel_id ?? null);
  return mensagem({
    embeds: [
      {
        color: OURO,
        title: `🗳️ ${corta(aw.name, 240)}: votação aberta!`,
        description:
          `São **${cats.length} perguntas**. Em cada uma, escolha **1 pessoa do servidor pelo @** (digite o nome para buscar).\n\n` +
          '🔒 **O voto é secreto:** as telas de votação só aparecem para você, e o bot não guarda quem votou em quem.\n' +
          '👥 **Qualquer um do servidor pode votar.**\n\n' +
          'Clique em **Votar** para começar. Dá para pular perguntas e mudar o voto até a votação fechar; ' +
          'no fim, clique em **Confirmar votos** para valer.',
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
  const [, tipo, idTexto] = i.data.custom_id.split(':');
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
  return erro('Formulário desconhecido.');
}

// ---------------------------------------------------------------- botões e menus

async function componente(i, env, ctx) {
  const partes = i.data.custom_id.split(':');
  const acao = partes[0];
  if (acao === 'rev') return revelar(i, env, ctx, partes[1], Number(partes[2]));
  if (acao === 'fim') return decidirEmpate(i, env, partes[1], Number(partes[2]));
  if (acao === 'apagar') {
    const aw = await db.awardPorId(env.DB, Number(partes[1]));
    if (!aw || aw.guild_id !== i.guild_id) return atualizar({ content: 'Esse Awards já não existe.', components: [] });
    if (!organizador(i, aw)) return erro('Só quem organiza pode apagar.');
    await db.apagar(env.DB, aw.id);
    return atualizar({ content: `🗑️ **${escapar(aw.name)}** apagado.`, components: [] });
  }
  return votar(i, env, acao, partes);
}

/** Nome de quem foi escolhido no menu de pessoas, como aparece no servidor. */
function escolhidoNoMenu(i, id) {
  const u = i.data.resolved?.users?.[id] ?? {};
  const m = i.data.resolved?.members?.[id] ?? {};
  return { bot: !!u.bot, nome: corta(m.nick || u.global_name || u.username || `usuário ${id}`, 80) };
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
  const [todasCats, votos, confirmado, desempates, nomes] = await Promise.all([
    db.categorias(env.DB, aw.id),
    db.votosDoEleitor(env.DB, aw.id, rodada, eleitor),
    db.confirmou(env.DB, aw.id, rodada, eleitor),
    rodada ? db.rodadas(env.DB, aw.id) : [],
    rodada ? db.pessoas(env.DB, aw.id) : new Map(),
  ]);
  let cats = todasCats;
  let opcoes = null; // no desempate: Map(pergunta → [{ id, nome }] dos empatados)
  let tituloTela = aw;
  if (rodada) {
    // No desempate, só as perguntas empatadas e só os empatados.
    const itens = desempates.filter((r) => r.round_no === rodada);
    cats = itens.map((it) => ({
      id: it.category_id,
      title: todasCats.find((c) => c.id === it.category_id)?.title ?? '?',
    }));
    opcoes = new Map(itens.map((it) => [it.category_id, it.options.map((id) => ({ id, nome: nomes.get(id) ?? 'alguém' }))]));
    tituloTela = { ...aw, name: `⚖️ Desempate · ${aw.name}` };
  }
  const tela = (idx) =>
    idx >= cats.length || idx < 0 || !Number.isInteger(idx)
      ? paginaRevisao(tituloTela, cats, votos, confirmado)
      : paginaVoto(tituloTela, cats, votos, idx, opcoes);

  switch (acao) {
    case 'votar':
      return mensagem(tela(confirmado ? cats.length : primeiraSemVoto(cats, votos)), { efemera: true });
    case 'v': {
      const idx = Number(partes[2]);
      const cat = cats[idx];
      const escolhido = String(i.data.values?.[0] ?? '');
      if (!cat || !escolhido) return atualizar(tela(idx));
      let nome;
      if (opcoes) {
        const empatado = opcoes.get(cat.id).find((p) => p.id === escolhido);
        if (!empatado) return atualizar(tela(idx));
        nome = empatado.nome;
      } else {
        const p = escolhidoNoMenu(i, escolhido);
        if (p.bot) return erro('Bot não concorre! 🤖 Escolha uma pessoa.');
        nome = p.nome;
      }
      await db.salvarVoto(env.DB, aw.id, rodada, eleitor, cat.id, escolhido, nome);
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
  const [cats, nomes, contagens, rodadas] = await Promise.all([
    db.categorias(DB, aw.id),
    db.pessoas(DB, aw.id),
    db.contagens(DB, aw.id),
    db.rodadas(DB, aw.id),
  ]);
  const apuracao = apurar(cats, nomes, contagens, rodadas);
  const melhor = melhorAmigo(apuracao);
  return {
    passos: passosRevelacao(aw, apuracao, melhor),
    resumo: resumoMensagens(aw, apuracao, melhor),
    empates: empatesPendentes(apuracao),
    nCategorias: cats.length,
  };
}

/** Abre a rodada de desempate; responder = mensagem (comando) ou atualizar (botão do encerrar). */
async function abrirDesempate(env, aw, responder = mensagem) {
  if (aw.status === 'rascunho') return erro('A votação nem foi aberta ainda.');
  if (aw.status === 'aberto')
    return erro(aw.round_no ? 'Já tem um desempate aberto. Feche com `/awards encerrar`.' : 'Primeiro feche a votação com `/awards encerrar`.');
  if (aw.reveal_pos > 0) return erro('A revelação já começou; agora não dá mais para desempatar.');
  const { empates } = await montarRevelacao(env.DB, aw);
  if (!empates.length) return erro('Não há nenhum empate para desempatar! 🎉 É só clicar em **Revelar próximo**.');

  const rodada = aw.round_no + 1;
  await db.abrirDesempate(
    env.DB,
    aw.id,
    rodada,
    empates.map((e) => ({ category_id: e.category_id, options: e.empatados.map((x) => x.id) })),
  );
  const lista = empates
    .map((e) => `**${escapar(e.titulo)}**\n↳ ${e.empatados.map((x) => `<@${x.id}>`).join(' x ')}`)
    .join('\n');
  return responder({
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

/** Botões da pergunta do encerrar quando há empate: desempatar ou revelar assim mesmo. */
async function decidirEmpate(i, env, escolha, id) {
  const aw = await db.awardPorId(env.DB, id);
  if (!aw || aw.guild_id !== i.guild_id) return atualizar({ components: [] });
  if (!organizador(i, aw)) return erro('Só quem organiza pode escolher. 😅');
  // O aviso do encerramento continua; a pergunta dá lugar à resposta escolhida.
  const avisoFim = String(i.message?.content ?? '').split('\n\n⚖️')[0];
  if (escolha === 'des')
    // A mensagem vira o aviso do desempate, com o botão Votar.
    return abrirDesempate(env, aw, (dados) => atualizar({ content: `${avisoFim}\n\n⚖️ Vamos desempatar!`, ...dados }));

  if (aw.status !== 'encerrado') return erro('Tem um desempate aberto: feche com `/awards encerrar`.');
  const [{ nCategorias }, { confirmados }] = await Promise.all([montarRevelacao(env.DB, aw), db.participacao(env.DB, aw.id, 0)]);
  const abertura = { embeds: [embedAbertura(aw, confirmados, nCategorias, aw.reveal_pos)], components: [botoesRevelar(aw.id)] };
  const destino = aw.result_channel;
  const empatado = `${avisoFim}\n\n⚖️ Vai ficar empatado mesmo! 😄`;
  if (!destino || destino === i.channel_id) return atualizar({ content: empatado, ...abertura }); // a mensagem vira o cartão da revelação
  const r = await enviarNoCanal(env.DISCORD_TOKEN, destino, abertura);
  if (!r.ok) return erro(problemaNoCanal(r.status, destino));
  return atualizar({ content: `${empatado} A revelação está em <#${destino}>.`, components: [] });
}

async function revelar(i, env, ctx, modo, id) {
  const aw = await db.awardPorId(env.DB, id);
  if (!aw || aw.guild_id !== i.guild_id) return atualizar({ components: [] });
  if (!organizador(i, aw)) return erro('Só quem organiza pode revelar os prêmios. Segura a ansiedade aí! 😅');
  if (aw.status !== 'encerrado') return erro('Tem um desempate aberto: feche com `/awards encerrar` antes de revelar.');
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
