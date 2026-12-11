// /tournament: torneio mata-mata com votação por lotes de confrontos.
// Fluxo: criar → adicionar/remover/participantes → iniciar (sorteia a chave e abre o 1º lote) →
// cada lote fecha sozinho no prazo (cron a cada minuto, em verificarPrazos) ou com /tournament fechar →
// empate: quem organiza escolhe revotar ou quem passa → ... → campeão.
import { R, mensagem, atualizar, modal, rotulo, campoTexto, campoDoModal, linha, botao, menu, followup, enviarNoCanal, enviarArquivoNoCanal, editarNoCanal } from './discord.js';
import * as db from './torneio-db.js';
import { escapar, corta } from './resultados.js';
import { erro, aviso, usuario, organizador, chaveEleitor } from './comum.js';
import { htmlChave, gerarImagem, textoChave, nomeFase } from './chave.js';

export const MIN_PARTICIPANTES = 2;
export const MAX_PARTICIPANTES = 128;
const POR_MENSAGEM = 20; // confrontos listados por mensagem de votação (o texto do cartão tem limite)
const ROXO = 0xa78bfa;
const VERDE = 0x00e676;
const AMARELO = 0xffc400;
const SITUACAO = { rascunho: '📝 Rascunho', andamento: '⚔️ Em andamento', encerrado: '🏆 Encerrado' };
const segundos = (ms) => Math.floor(ms / 1000);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** "12 horas", "30 minutos", "1 hora e 30 minutos". */
export function textoHoras(horas) {
  const min = Math.round(horas * 60);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const partes = [];
  if (h) partes.push(plural(h, 'hora', 'horas'));
  if (m) partes.push(plural(m, 'minuto', 'minutos'));
  return partes.join(' e ') || '1 minuto';
}

/** Tamanho da chave: a menor potência de 2 que cabe todo mundo. */
const tamanhoDaChave = (n) => {
  let t = 2;
  while (t < n) t *= 2;
  return t;
};

function embaralhar(lista) {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Sorteia a chave. Quem passa direto (quando não dá potência de 2) também é sorteado,
 * espalhado pela chave para que dois "passa direto" não se encontrem logo na 2ª fase.
 */
export function sortear(ids) {
  const tamanho = tamanhoDaChave(ids.length);
  const fases = Math.log2(tamanho);
  const ordem = embaralhar(ids);
  const metade = tamanho / 2;
  const byes = tamanho - ids.length;
  const comBye = new Set(Array.from({ length: byes }, (_, k) => Math.floor((k * metade) / byes)));
  const confrontos = [];
  let k = 0;
  for (let slot = 0; slot < metade; slot++) {
    if (comBye.has(slot)) {
      const a = ordem[k++];
      confrontos.push({ round: 0, slot, a, b: null, winner: a, status: 'decidido', bye: true });
    } else confrontos.push({ round: 0, slot, a: ordem[k++], b: ordem[k++], status: 'pronto' });
  }
  for (let r = 1; r < fases; r++)
    for (let slot = 0; slot < metade >> r; slot++) confrontos.push({ round: r, slot, a: null, b: null, status: 'aguardando' });
  // Quem passou direto já vai para a 2ª fase.
  for (const c of confrontos.filter((c) => c.bye)) {
    const prox = confrontos.find((p) => p.round === 1 && p.slot === c.slot >> 1);
    prox[c.slot % 2 === 0 ? 'a' : 'b'] = c.winner;
  }
  for (const c of confrontos) if (c.round === 1 && c.a && c.b) c.status = 'pronto';
  return { tamanho, fases, byes, confrontos };
}

/** Limpa a lista do formulário: uma por linha, sem numeração/marcadores e sem repetidos. */
function nomesDoTexto(texto) {
  const vistos = new Set();
  const saida = [];
  for (const bruto of String(texto ?? '').split(/\r?\n/)) {
    const nome = bruto.replace(/^\s*(?:\d+\s*[.)\-–]|[-*•])\s+/, '').trim();
    const chave = nome.toLocaleLowerCase('pt-BR');
    if (!nome || vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(nome);
  }
  return saida;
}

// ---------------------------------------------------------------- comandos

export async function comandoTorneio(i, env, ctx) {
  const sub = i.data.options?.[0];
  const opcoes = Object.fromEntries((sub?.options ?? []).map((o) => [o.name, o.value]));
  const t = await db.torneioAtual(env.DB, i.guild_id);

  if (sub?.name === 'criar') {
    if (t && t.status !== 'encerrado')
      return erro(`Já existe o torneio **${escapar(t.name)}** (${SITUACAO[t.status]}). Termine ele ou use \`/tournament apagar\`.`);
    const nome = String(opcoes.nome ?? '').trim();
    if (!nome) return erro('Dê um nome para o torneio.');
    await db.criarTorneio(env.DB, { guild: i.guild_id, nome, autor: usuario(i).id });
    return aviso(
      `✅ Torneio **${escapar(nome)}** criado!\n\n**Próximos passos**\n` +
        '1. `/tournament adicionar`: pôr os participantes (um por linha)\n' +
        '2. `/tournament participantes`: conferir a lista (e `/tournament remover` para tirar alguém)\n' +
        '3. `/tournament iniciar`: no canal da votação, dizendo quantos confrontos votar por vez e quantas horas cada lote dura',
    );
  }

  if (!t) return erro('Ainda não há nenhum torneio neste servidor. Comece com `/tournament criar`.');
  const naoComecou = () =>
    t.status === 'rascunho' ? null : erro('O torneio já começou, então a lista de participantes não muda mais.');

  switch (sub?.name) {
    case 'adicionar': {
      const bloqueio = naoComecou();
      if (bloqueio) return bloqueio;
      const n = (await db.participantes(env.DB, t.id)).length;
      if (n >= MAX_PARTICIPANTES) return erro(`O torneio já tem o máximo de ${MAX_PARTICIPANTES} participantes.`);
      return modal(`tm:add:${t.id}`, `Participantes · ${t.name}`, [
        rotulo(
          'Um participante por linha',
          `Já ${n === 1 ? 'tem 1' : `são ${n}`}. Máximo de ${MAX_PARTICIPANTES}. Repetidos são ignorados.`,
          campoTexto('nomes', { placeholder: 'Ex.:\nCounter-Strike\nMinecraft\nValorant' }),
        ),
      ]);
    }
    case 'remover': {
      const bloqueio = naoComecou();
      if (bloqueio) return bloqueio;
      const lista = await db.participantes(env.DB, t.id);
      const valor = String(opcoes.participante ?? '').trim();
      const alvo =
        lista.find((e) => String(e.id) === valor) ??
        lista.find((e) => e.name.toLocaleLowerCase('pt-BR') === valor.toLocaleLowerCase('pt-BR'));
      if (!alvo) return erro('Não achei esse participante. Escolha um da lista que aparece ao digitar.');
      await db.removerParticipante(env.DB, t.id, alvo.id);
      return aviso(`🗑️ **${escapar(alvo.name)}** saiu do torneio. Agora ${lista.length - 1 === 1 ? 'é **1** participante' : `são **${lista.length - 1}** participantes`}.`);
    }
    case 'participantes':
      return mensagem({ embeds: [await embedParticipantes(env.DB, t)] }, { efemera: true });
    case 'iniciar':
      return iniciar(i, env, ctx, t, opcoes);
    case 'chave': {
      if (t.status === 'rascunho')
        return erro('O torneio ainda não começou: a chave é sorteada no `/tournament iniciar`. Veja a lista em `/tournament participantes`.');
      ctx.waitUntil(publicarChave(env, t, i.channel_id, { content: `🗺️ Chave do **${escapar(t.name)}**` }));
      return aviso('🖼️ Gerando a chave… ela aparece aqui no canal em alguns segundos.');
    }
    case 'fechar': {
      if (t.status !== 'andamento') return erro(t.status === 'rascunho' ? 'O torneio nem começou ainda.' : 'Esse torneio já acabou.');
      const lote = await db.loteAberto(env.DB, t.id);
      if (!lote) {
        const empates = (await db.partidas(env.DB, t.id)).filter((m) => m.status === 'empate').length;
        return erro(
          'Não há nenhum lote aberto agora.' +
            (empates ? ` Tem ${plural(empates, 'empate esperando', 'empates esperando')} a escolha de quem organiza.` : ''),
        );
      }
      const agora = Date.now();
      await db.adiantarPrazo(env.DB, lote.id, agora);
      ctx.waitUntil(fecharLote(env, lote.id, agora));
      return aviso(`🔒 Fechando o lote ${lote.number}… o resultado sai em <#${t.channel_id}> em alguns segundos.`);
    }
    case 'apagar':
      return mensagem(
        {
          content:
            `🗑️ Apagar o torneio **${escapar(t.name)}** (${SITUACAO[t.status]})?\n` +
            'Participantes, chave e votos somem **para sempre**. Se não for isso, é só ignorar esta mensagem.',
          components: [linha(botao('Apagar de vez', `tapagar:${t.id}`, 4))],
        },
        { efemera: true },
      );
  }
  return erro('Comando desconhecido.');
}

async function embedParticipantes(DB, t) {
  const lista = await db.participantes(DB, t.id);
  const n = lista.length;
  const fields = [
    { name: 'Situação', value: SITUACAO[t.status], inline: true },
    { name: 'Participantes', value: String(n), inline: true },
  ];
  if (n >= MIN_PARTICIPANTES) {
    const tam = t.size ?? tamanhoDaChave(n);
    const byes = tam - n;
    fields.push({
      name: 'Chave',
      value: `${plural(Math.log2(tam), 'fase', 'fases')}${byes ? ` · ${plural(byes, 'passa', 'passam')} direto da 1ª fase (sorteado)` : ''}`,
      inline: true,
    });
  }
  return {
    color: ROXO,
    title: `📋 ${corta(t.name, 240)}`,
    description: corta(
      n ? lista.map((e, k) => `${k + 1}. ${escapar(e.name)}`).join('\n') : '*Ninguém ainda: use `/tournament adicionar`.*',
      4000,
    ),
    fields,
  };
}

async function iniciar(i, env, ctx, t, opcoes) {
  if (t.status === 'andamento') return erro('O torneio já começou! Para ver a chave: `/tournament chave`.');
  if (t.status === 'encerrado') return erro('Esse torneio já acabou. Crie outro com `/tournament criar`.');
  const lista = await db.participantes(env.DB, t.id);
  if (lista.length < MIN_PARTICIPANTES)
    return erro(`Precisa de pelo menos ${MIN_PARTICIPANTES} participantes (tem ${lista.length}). Use \`/tournament adicionar\`.`);
  const porLote = Math.trunc(Number(opcoes.confrontos));
  const horas = Number(opcoes.horas);
  if (!(porLote >= 1)) return erro('A quantidade de confrontos por vez tem de ser pelo menos 1.');
  if (!(horas > 0) || horas > 24 * 30) return erro('A duração de cada lote tem de ser mais que 0 e até 720 horas.');

  const sorteio = sortear(lista.map((e) => e.id));
  const [inicio] = await db.iniciar(env.DB, t, {
    canal: i.channel_id,
    porLote,
    horas,
    tamanho: sorteio.tamanho,
    confrontos: sorteio.confrontos,
  });
  if (!inicio.meta.changes) return erro('O torneio já foi iniciado.');
  const tt = { ...t, status: 'andamento', channel_id: i.channel_id, per_batch: porLote, hours: horas, size: sorteio.tamanho };

  // A resposta avisa todo mundo; a chave e os confrontos do 1º lote saem logo depois, em nome do bot.
  ctx.waitUntil(
    (async () => {
      const ok = await seguirEmFrente(env, tt, { cabecalho: `🗺️ A chave sorteada do **${escapar(t.name)}**:`, chamar: false });
      if (!ok)
        await followup(i.application_id, i.token, {
          content:
            '⚠️ Não consegui postar a chave e a votação neste canal. Confira se o bot pode ver o canal, enviar mensagens, ' +
            'anexar arquivos e inserir links aqui, e depois use `/tournament chave`.',
          flags: 64,
        });
    })(),
  );

  const descricao =
    `**${plural(lista.length, 'participante', 'participantes')}**, chave sorteada agora (${plural(sorteio.fases, 'fase', 'fases')}).` +
    (sorteio.byes ? `\n🎟️ ${plural(sorteio.byes, 'participante passa', 'participantes passam')} direto para a 2ª fase (também sorteado).` : '') +
    `\n\n🗳️ A votação é em lotes de até **${plural(porLote, 'confronto', 'confrontos')}**, só da fase atual, e cada lote fica aberto por **${textoHoras(horas)}**.` +
    '\n🔒 O voto é secreto e dá para trocar até o lote fechar. A chave e os confrontos aparecem aqui embaixo.';
  return mensagem({
    content: `@here 🏆 O torneio **${escapar(t.name)}** começou!`,
    allowed_mentions: { parse: ['everyone'] },
    embeds: [{ color: ROXO, title: `⚔️ ${corta(t.name, 240)}`, description: descricao }],
  });
}

// ---------------------------------------------------------------- formulário e autocompletar

export async function modalTorneio(i, env) {
  const [, tipo, idTexto] = i.data.custom_id.split(':');
  const t = await db.torneioPorId(env.DB, Number(idTexto));
  if (!t || t.guild_id !== i.guild_id) return erro('Torneio não encontrado.');
  if (tipo !== 'add') return erro('Formulário desconhecido.');
  if (t.status !== 'rascunho') return erro('O torneio já começou, então a lista de participantes não muda mais.');
  const nomes = nomesDoTexto(campoDoModal(i.data.components, 'nomes')?.value);
  if (!nomes.length) return erro('Mande pelo menos 1 nome.');
  if (nomes.some((n) => n.length > 80)) return erro('Cada nome pode ter até 80 caracteres.');
  const atuais = await db.participantes(env.DB, t.id);
  const jaTem = new Set(atuais.map((e) => e.name.toLocaleLowerCase('pt-BR')));
  const novos = nomes.filter((n) => !jaTem.has(n.toLocaleLowerCase('pt-BR')));
  const repetidos = nomes.length - novos.length;
  if (!novos.length) return aviso('Nenhum nome novo: todos já estavam na lista.');
  if (atuais.length + novos.length > MAX_PARTICIPANTES)
    return erro(`Assim seriam ${atuais.length + novos.length} participantes; o máximo é ${MAX_PARTICIPANTES}.`);
  await db.adicionarParticipantes(env.DB, t.id, novos);
  const total = atuais.length + novos.length;
  return aviso(
    `✅ ${plural(novos.length, 'participante adicionado', 'participantes adicionados')}` +
      (repetidos ? ` (${plural(repetidos, 'já estava', 'já estavam')} na lista)` : '') +
      `. Agora ${total === 1 ? 'é **1**' : `são **${total}**`}. Confira com \`/tournament participantes\`.`,
  );
}

/** Autocompletar do /tournament remover: os participantes do torneio. */
export async function autocompletarTorneio(i, env) {
  const digitado = String(i.data.options?.[0]?.options?.find((o) => o.focused)?.value ?? '').toLocaleLowerCase('pt-BR');
  const t = await db.torneioAtual(env.DB, i.guild_id);
  const lista = t && t.status === 'rascunho' ? await db.participantes(env.DB, t.id) : [];
  const choices = lista
    .filter((e) => e.name.toLocaleLowerCase('pt-BR').includes(digitado))
    .slice(0, 25)
    .map((e) => ({ name: corta(e.name, 100), value: String(e.id) }));
  return { type: R.SUGESTOES, data: { choices } };
}

// ---------------------------------------------------------------- botões

export async function componenteTorneio(i, env, ctx, partes) {
  const [acao] = partes;
  if (['tvotar', 'tv', 'tvn', 'tvr', 'tvi'].includes(acao)) return cedula(i, env, ctx, partes);
  if (acao === 'te') return decidirEmpate(i, env, ctx, Number(partes[1]), partes[2]);
  if (acao === 'tapagar') {
    const t = await db.torneioPorId(env.DB, Number(partes[1]));
    if (!t || t.guild_id !== i.guild_id) return atualizar({ content: 'Esse torneio já não existe.', components: [] });
    if (!organizador(i, t)) return erro('Só quem organiza pode apagar.');
    await db.apagar(env.DB, t.id);
    return atualizar({ content: `🗑️ Torneio **${escapar(t.name)}** apagado.`, components: [] });
  }
  return erro('Botão desconhecido.');
}

/**
 * Cédula do lote, só de quem votou (mensagens efêmeras), como no /awards: um confronto por vez, com o voto em verde.
 *   tvotar:lote          botão 🗳️ Votar da mensagem do canal (abre a cédula)
 *   tv:confronto:tentativa:lado:k   voto no confronto k (e vai para o próximo sem voto)
 *   tvn:lote:k           ir para o confronto k        tvr:lote   revisão        tvi:lote   menu "ir para"
 */
async function cedula(i, env, ctx, [acao, idTexto, ...resto]) {
  const daCedula = acao !== 'tvotar'; // os outros botões estão na própria cédula, que é atualizada no lugar
  const fechado = (texto) => (daCedula ? atualizar({ content: texto, embeds: [], components: [] }) : erro(texto));
  let lote;
  let m = null;
  if (acao === 'tv') {
    m = await db.partidaPorId(env.DB, Number(idTexto));
    if (!m) return fechado('Esse confronto não existe mais.');
    if (m.status !== 'votando' || m.attempt !== Number(resto[0])) return fechado('🔒 A votação desse confronto já fechou.');
    lote = await db.lotePorId(env.DB, m.batch_id);
  } else lote = await db.lotePorId(env.DB, Number(idTexto));
  const t = lote && (await db.torneioPorId(env.DB, lote.tournament_id));
  if (!t || t.guild_id !== i.guild_id) return fechado('Esse lote não existe mais.');
  if (lote.status !== 'aberto' || lote.closes_at <= Date.now()) return fechado('🔒 Esse lote já fechou; o resultado sai no canal em instantes.');

  const eleitor = await chaveEleitor(env.VOTER_SECRET, `t${t.id}`, usuario(i).id);
  if (m) {
    const lado = resto[1];
    if (lado !== 'a' && lado !== 'b') return erro('Botão desconhecido.');
    await db.votar(env.DB, m.id, m.attempt, eleitor, lado);
  }
  const [doLote, meus, nomes] = await Promise.all([
    db.partidasDoLote(env.DB, lote.id),
    db.votosDoEleitorNoLote(env.DB, lote.id, eleitor),
    nomesDoTorneio(env.DB, t.id),
  ]);
  const ordem = JSON.parse(lote.messages ?? '[]').flatMap((x) => x.matches);
  const confrontos = [...ordem.map((id) => doLote.find((x) => x.id === id)).filter(Boolean), ...doLote.filter((x) => !ordem.includes(x.id))]
    .filter((x) => x.status === 'votando');
  if (m) ctx.waitUntil(atualizarContador(env, t, lote, nomes));

  const semVoto = (de) => {
    const k = confrontos.findIndex((x, j) => j >= de && !meus.has(x.id));
    return k >= 0 ? k : confrontos.findIndex((x) => !meus.has(x.id));
  };
  let tela;
  if (acao === 'tvotar') tela = semVoto(0);
  else if (acao === 'tv') tela = semVoto(Number(resto[2]) + 1);
  else if (acao === 'tvn') tela = Number(resto[0]);
  else if (acao === 'tvi') tela = Number(i.data.values?.[0]);
  else tela = -1;
  const dados =
    Number.isInteger(tela) && tela >= 0 && tela < confrontos.length
      ? telaConfronto(t, lote, confrontos, tela, nomes, meus)
      : telaRevisao(t, lote, confrontos, nomes, meus);
  return daCedula ? atualizar(dados) : mensagem(dados, { efemera: true });
}

const rodapeCedula = (lote) =>
  `🔒 Só você vê esta cédula, e o voto é secreto. Dá para trocar até o lote fechar, <t:${segundos(lote.closes_at)}:R>.`;

/** Um confronto da cédula: os dois lados como botões (o seu voto em verde), anterior/próximo e a revisão. */
function telaConfronto(t, lote, confrontos, k, nomes, meus) {
  const m = confrontos[k];
  const a = nomes.get(m.a_entry);
  const b = nomes.get(m.b_entry);
  const voto = meus.get(m.id);
  const lado = (x, nome) => botao(corta(voto === x ? `✅ ${nome}` : nome, 80), `tv:${m.id}:${m.attempt}:${x}:${k}`, voto === x ? 3 : voto ? 2 : 1);
  const faltam = confrontos.filter((x) => !meus.has(x.id)).length;
  return {
    embeds: [
      {
        color: voto ? VERDE : ROXO,
        title: corta(`🗳️ ${t.name} · ${nomeFase(t.size, lote.round)} · lote ${lote.number}`, 256),
        description:
          `**Confronto ${k + 1} de ${confrontos.length}**${m.attempt ? ' · 🔁 revotação' : ''}\n\n` +
          `## ${escapar(a)} ⚔️ ${escapar(b)}\n` +
          (voto ? `✅ Seu voto: **${escapar(voto === 'a' ? a : b)}**` : 'Clique em quem você quer que passe.') +
          `\n\n${faltam ? `Falta${faltam === 1 ? '' : 'm'} ${plural(faltam, 'confronto', 'confrontos')} sem voto.` : '✅ Você já votou em todos os confrontos do lote.'}\n` +
          rodapeCedula(lote),
      },
    ],
    components: [
      linha(lado('a', a), lado('b', b)),
      linha(
        botao('◀ Anterior', `tvn:${lote.id}:${k - 1}`, 2, k === 0),
        botao('Próximo ▶', `tvn:${lote.id}:${k + 1}`, 2, k === confrontos.length - 1),
        botao('📋 Revisão', `tvr:${lote.id}`, 2),
      ),
    ],
  };
}

/** Revisão da cédula: todos os confrontos do lote com o voto de cada um, e um menu para ir a qualquer um. */
function telaRevisao(t, lote, confrontos, nomes, meus) {
  const linhas = confrontos.map((m, k) => {
    const a = escapar(nomes.get(m.a_entry));
    const b = escapar(nomes.get(m.b_entry));
    const voto = meus.get(m.id);
    if (voto === 'a') return `**${k + 1}.** ✅ **${a}** x ${b}`;
    if (voto === 'b') return `**${k + 1}.** ${a} x **${b}** ✅`;
    return `**${k + 1}.** ${a} x ${b} · *sem voto*`;
  });
  const faltam = confrontos.filter((x) => !meus.has(x.id)).length;
  const componentes = [];
  if (confrontos.length > 1)
    componentes.push(
      linha(
        menu(
          `tvi:${lote.id}`,
          'Ir para um confronto…',
          confrontos.slice(0, 25).map((m, k) => ({
            label: corta(`${k + 1}. ${nomes.get(m.a_entry)} x ${nomes.get(m.b_entry)}`, 100),
            value: String(k),
            ...(meus.has(m.id) ? { description: corta(`Seu voto: ${nomes.get(meus.get(m.id) === 'a' ? m.a_entry : m.b_entry)}`, 100) } : {}),
          })),
        ),
      ),
    );
  if (faltam) componentes.push(linha(botao('🗳️ Votar nos que faltam', `tvn:${lote.id}:${confrontos.findIndex((x) => !meus.has(x.id))}`, 1)));
  return {
    embeds: [
      {
        color: faltam ? ROXO : VERDE,
        title: corta(`📋 Seus votos · ${nomeFase(t.size, lote.round)} · lote ${lote.number}`, 256),
        description: corta(
          linhas.join('\n') +
            `\n\n${faltam ? `Falta${faltam === 1 ? '' : 'm'} ${plural(faltam, 'confronto', 'confrontos')} sem voto.` : '✅ Pronto! Você votou em todos os confrontos do lote.'}\n` +
            rodapeCedula(lote),
          4000,
        ),
      },
    ],
    components: componentes,
  };
}

/** Reedita as mensagens de votação do lote no canal com quantas pessoas já votaram. */
async function atualizarContador(env, t, lote, nomes) {
  const mensagens = JSON.parse(lote.messages ?? '[]');
  if (!mensagens.length) return;
  const [doLote, votaram] = await Promise.all([db.partidasDoLote(env.DB, lote.id), db.quantosVotaram(env.DB, lote.id)]);
  for (const [g, msg] of mensagens.entries()) {
    const grupo = msg.matches.map((id) => doLote.find((x) => x.id === id)).filter(Boolean);
    const inicio = mensagens.slice(0, g).reduce((n, x) => n + x.matches.length, 0);
    await editarNoCanal(env.DISCORD_TOKEN, t.channel_id, msg.id, {
      embeds: mensagemVotacao(t, lote, grupo, g, mensagens.length, nomes, votaram, inicio).embeds,
    });
  }
}

async function decidirEmpate(i, env, ctx, id, acao) {
  const m = await db.partidaPorId(env.DB, id);
  const t = m && (await db.torneioPorId(env.DB, m.tournament_id));
  if (!t || t.guild_id !== i.guild_id) return atualizar({ components: [] });
  if (!organizador(i, t)) return erro('Só quem organiza pode decidir o empate. 😅');
  const pergunta = String(i.message?.content ?? '').split('\n\n👉')[0];
  if (m.status !== 'empate') return atualizar({ content: pergunta, components: [] });
  const nomes = await nomesDoTorneio(env.DB, t.id);
  const quem = usuario(i).id;
  let texto;
  if (acao === 'r') {
    if (!(await db.revotar(env.DB, m))) return atualizar({ content: pergunta, components: [] });
    texto = `🔁 Vai ser **revotado** no próximo lote (escolha de <@${quem}>).`;
  } else if (acao === 'a' || acao === 'b') {
    const vencedor = acao === 'a' ? m.a_entry : m.b_entry;
    if (!(await db.decidirEmpate(env.DB, m, vencedor, quem))) return atualizar({ content: pergunta, components: [] });
    if (m.round < Math.log2(t.size) - 1) await env.DB.batch(db.levarAdiante(env.DB, t, m, vencedor));
    texto = `✅ **${escapar(nomes.get(vencedor))}** passa (escolha de <@${quem}>).`;
  } else return erro('Botão desconhecido.');
  ctx.waitUntil(seguirEmFrente(env, t, { cabecalho: `⚖️ Empate resolvido no **${escapar(t.name)}**! A chave agora:`, soComNovidade: true }));
  return atualizar({ content: `${pergunta}\n\n${texto}`, components: [] });
}

// ---------------------------------------------------------------- andamento do torneio

const nomesDoTorneio = async (DB, id) => new Map((await db.participantes(DB, id)).map((e) => [e.id, e.name]));

/**
 * Abre o próximo lote, se der: só da fase atual (a menor fase com confronto sem vencedor), revotações primeiro.
 * Devolve { lote, partidas }, { fim: true } (todos decididos: torneio encerrado agora) ou null (nada a abrir).
 */
async function abrirProximoLote(env, t, agora = Date.now()) {
  const todas = await db.partidas(env.DB, t.id);
  const pendentes = todas.filter((m) => m.status !== 'decidido');
  if (!pendentes.length) return (await db.encerrar(env.DB, t.id)) ? { fim: true } : null;
  if (await db.loteAberto(env.DB, t.id)) return null;
  const rodada = Math.min(...pendentes.map((m) => m.round));
  const prontas = pendentes
    .filter((m) => m.round === rodada && m.status === 'pronto')
    .sort((x, y) => y.attempt - x.attempt || x.slot - y.slot)
    .slice(0, t.per_batch);
  if (!prontas.length) return null; // só sobraram empates esperando quem organiza
  const numero = (await db.contarLotes(env.DB, t.id)) + 1;
  const fecha = agora + Math.round(t.hours * 3600 * 1000);
  const id = await db.abrirLote(env.DB, t, { numero, rodada, agora, fecha, ids: prontas.map((m) => m.id) });
  if (!id) return null;
  return { lote: { id, number: numero, round: rodada, closes_at: fecha }, partidas: prontas.map((m) => ({ ...m, status: 'votando' })) };
}

/**
 * Depois de iniciar ou de resolver um empate: abre o próximo lote (se der) e posta a chave e a votação.
 * soComNovidade: só posta se abriu lote ou acabou o torneio. Devolve false se não conseguiu postar no canal.
 */
async function seguirEmFrente(env, t, { cabecalho, chamar = true, soComNovidade = false }) {
  const prox = await abrirProximoLote(env, t);
  if (prox?.fim) return anunciarCampeao(env, t);
  if (soComNovidade && !prox) return true;
  const ok = await publicarChave(env, t, t.channel_id, { content: cabecalho });
  if (prox) return (await postarVotacao(env, t, prox.lote, prox.partidas, chamar)) && ok;
  return ok;
}

/** Mensagem do canal com os confrontos do lote (até 20 por mensagem) e o botão 🗳️ Votar. */
function mensagemVotacao(t, lote, grupo, g, nGrupos, nomes, votaram = 0, inicio = g * POR_MENSAGEM) {
  const fecha = segundos(lote.closes_at);
  const linhas = grupo.map(
    (m, j) => `**${inicio + j + 1}.** ${escapar(nomes.get(m.a_entry))} ⚔️ ${escapar(nomes.get(m.b_entry))}${m.attempt ? ' · 🔁 revotação' : ''}`,
  );
  return {
    embeds: [
      {
        color: ROXO,
        title: corta(`⚔️ ${t.name} · ${nomeFase(t.size, lote.round)} · lote ${lote.number}${nGrupos > 1 ? ` (${g + 1}/${nGrupos})` : ''}`, 256),
        description: corta(
          linhas.join('\n') +
            '\n\nClique em **🗳️ Votar**: abre uma cédula só sua, um confronto por vez. 🔒 O voto é secreto e dá para trocar até fechar.' +
            `\n⏰ Fecha <t:${fecha}:R> (<t:${fecha}:f>).` +
            `\n👥 ${votaram ? plural(votaram, 'pessoa já votou', 'pessoas já votaram') : 'Ninguém votou ainda'}.`,
          4000,
        ),
      },
    ],
    components: [linha(botao('🗳️ Votar', `tvotar:${lote.id}`, 1))],
  };
}

/** Posta as mensagens de votação de um lote e guarda os IDs delas (para o contador e para fechar). */
async function postarVotacao(env, t, lote, partidas, chamar) {
  const nomes = await nomesDoTorneio(env.DB, t.id);
  const grupos = [];
  for (let k = 0; k < partidas.length; k += POR_MENSAGEM) grupos.push(partidas.slice(k, k + POR_MENSAGEM));
  const guardadas = [];
  let ok = true;
  for (const [g, grupo] of grupos.entries()) {
    const dados = mensagemVotacao(t, lote, grupo, g, grupos.length, nomes);
    if (g === 0 && chamar) {
      dados.content = `@here 🗳️ Novo lote do **${escapar(t.name)}** aberto: ${nomeFase(t.size, lote.round)}, ${plural(partidas.length, 'confronto', 'confrontos')}!`;
      dados.allowed_mentions = { parse: ['everyone'] };
    }
    const r = await enviarNoCanal(env.DISCORD_TOKEN, t.channel_id, dados);
    if (!r.ok) ok = false;
    else guardadas.push({ id: r.id, matches: grupo.map((m) => m.id) });
  }
  await db.guardarMensagensDoLote(env.DB, lote.id, guardadas);
  return ok;
}

/** Linha do placar de um confronto: "✅ **A** 5 x 3 B", "A 3 x 5 **B** ✅" ou "⚖️ A 2 x 2 B · empate". */
function linhaPlacar(m, nomes) {
  const a = escapar(nomes.get(m.a_entry));
  const b = escapar(nomes.get(m.b_entry));
  if (!m.winner) return `⚖️ ${a} **${m.votes_a} x ${m.votes_b}** ${b} · empate`;
  return m.winner === m.a_entry ? `✅ **${a}** ${m.votes_a} x ${m.votes_b} ${b}` : `${a} ${m.votes_a} x ${m.votes_b} **${b}** ✅`;
}

/** Fecha um lote: apura, leva os vencedores adiante, posta o resultado e a chave e abre o próximo lote. */
export async function fecharLote(env, loteId, agora = Date.now(), { tentarDeNovo = false } = {}) {
  const lote = await db.lotePorId(env.DB, loteId);
  if (!lote || !(await db.marcarLoteFechado(env.DB, lote.id, agora))) return;
  const t = await db.torneioPorId(env.DB, lote.tournament_id);
  if (!t) return;
  const ultimaFase = Math.log2(t.size) - 1;
  const [partidas, votos, votaram, nomes] = await Promise.all([
    db.partidasDoLote(env.DB, lote.id),
    db.contagemDoLote(env.DB, lote.id),
    db.quantosVotaram(env.DB, lote.id),
    nomesDoTorneio(env.DB, t.id),
  ]);
  const comandos = [];
  const apuradas = [];
  for (const m of partidas.filter((m) => m.status === 'votando')) {
    const c = votos.get(m.id) ?? { a: 0, b: 0 };
    const vencedor = c.a > c.b ? m.a_entry : c.b > c.a ? m.b_entry : null;
    comandos.push(db.placar(env.DB, m, { a: c.a, b: c.b, vencedor }));
    if (vencedor && m.round < ultimaFase) comandos.push(...db.levarAdiante(env.DB, t, m, vencedor));
    apuradas.push({ ...m, votes_a: c.a, votes_b: c.b, winner: vencedor });
  }
  if (comandos.length) await env.DB.batch(comandos);

  // Na ordem em que os confrontos foram mostrados na votação.
  const mensagens = JSON.parse(lote.messages ?? '[]');
  const ordem = mensagens.flatMap((x) => x.matches);
  const porId = new Map(apuradas.map((m) => [m.id, m]));
  const emOrdem = [...ordem.map((id) => porId.get(id)).filter(Boolean), ...apuradas.filter((m) => !ordem.includes(m.id))];
  const numero = new Map(emOrdem.map((m, k) => [m.id, k + 1]));
  const fase = nomeFase(t.size, lote.round);

  // As mensagens de votação perdem os botões e mostram o placar.
  for (const msg of mensagens) {
    const linhas = msg.matches.filter((id) => porId.has(id)).map((id) => `**${numero.get(id)}.** ${linhaPlacar(porId.get(id), nomes)}`);
    await editarNoCanal(env.DISCORD_TOKEN, t.channel_id, msg.id, {
      embeds: [{ color: VERDE, title: corta(`🔒 ${t.name} · ${fase} · lote ${lote.number}: fechado`, 256), description: linhas.join('\n') || '—' }],
      components: [],
    });
  }

  const empates = emOrdem.filter((m) => !m.winner);
  const resumo = {
    embeds: [
      {
        color: empates.length ? AMARELO : VERDE,
        title: corta(`🔒 ${t.name} · ${fase} · lote ${lote.number} fechado!`, 256),
        description: corta(emOrdem.map((m) => `**${numero.get(m.id)}.** ${linhaPlacar(m, nomes)}`).join('\n') || '—', 4000),
        footer: { text: `${plural(votaram, 'pessoa votou', 'pessoas votaram')} neste lote` },
      },
    ],
  };
  await enviarNoCanal(env.DISCORD_TOKEN, t.channel_id, resumo);

  const prox = await abrirProximoLote(env, t, agora);
  if (prox?.fim) return anunciarCampeao(env, t, { tentarDeNovo });
  await publicarChave(env, t, t.channel_id, { content: `🗺️ A chave do **${escapar(t.name)}** agora:` }, { tentarDeNovo });
  for (const m of empates) {
    const a = nomes.get(m.a_entry);
    const b = nomes.get(m.b_entry);
    await enviarNoCanal(env.DISCORD_TOKEN, t.channel_id, {
      content:
        `⚖️ **Empate** no lote ${lote.number}: **${escapar(a)}** ${m.votes_a} x ${m.votes_b} **${escapar(b)}**\n\n` +
        `👉 <@${t.created_by}>, quem organiza decide: revotar no próximo lote ou escolher quem passa.`,
      allowed_mentions: { users: [t.created_by] },
      components: [
        linha(
          botao('🔁 Revotar', `te:${m.id}:r`, 2),
          botao(corta(`✅ ${a} passa`, 80), `te:${m.id}:a`, 3),
          botao(corta(`✅ ${b} passa`, 80), `te:${m.id}:b`, 3),
        ),
      ],
    });
  }
  if (prox) await postarVotacao(env, t, prox.lote, prox.partidas, true);
}

/** Cron (a cada minuto): fecha os lotes que já passaram do prazo. */
export async function verificarPrazos(env, agora = Date.now()) {
  for (const lote of await db.lotesVencidos(env.DB, agora)) {
    try {
      await fecharLote(env, lote.id, agora, { tentarDeNovo: true });
    } catch (e) {
      console.error('falha ao fechar o lote', lote.id, e);
    }
  }
}

async function anunciarCampeao(env, t, opcoes) {
  const vista = await montarVista(env.DB, { ...t, status: 'encerrado' });
  return publicarChave(
    env,
    t,
    t.channel_id,
    {
      content: `@here 🏆 O torneio **${escapar(t.name)}** acabou! O campeão é **${escapar(vista.campeao ?? '?')}**! 🎉`,
      allowed_mentions: { parse: ['everyone'] },
    },
    opcoes,
    vista,
  );
}

// ---------------------------------------------------------------- chave

/** Monta a "vista" que o desenho da chave usa (src/chave.js), a partir do banco. */
export async function montarVista(DB, t) {
  const [partidas, nomes] = await Promise.all([db.partidas(DB, t.id), nomesDoTorneio(DB, t.id)]);
  const fases = Math.log2(t.size);
  const rodadas = Array.from({ length: fases }, () => []);
  for (const m of partidas) {
    const mostraPlacar = m.status === 'decidido' || m.status === 'empate';
    rodadas[m.round][m.slot] = {
      a: { nome: m.a_entry ? nomes.get(m.a_entry) ?? '?' : null, pts: mostraPlacar ? m.votes_a : null },
      b: { nome: m.b_entry ? nomes.get(m.b_entry) ?? '?' : null, pts: mostraPlacar ? m.votes_b : null },
      estado: m.status,
      vence: m.status === 'decidido' ? (m.winner === m.a_entry ? 'a' : 'b') : null,
      desempate: !!m.decided_by,
      bye: !!m.bye,
    };
  }
  const final = rodadas[fases - 1][0];
  const pendentes = partidas.filter((m) => m.status !== 'decidido');
  return {
    nome: t.name,
    participantes: nomes.size,
    tamanho: t.size,
    rodadas,
    campeao: final.vence ? final[final.vence].nome : null,
    faseAtual: pendentes.length ? nomeFase(t.size, Math.min(...pendentes.map((m) => m.round))) : 'Final',
  };
}

/** Posta a chave: em imagem (Browser Run) ou, se não der, em texto colorido. */
async function publicarChave(env, t, canal, dados, { tentarDeNovo = false } = {}, vistaPronta = null) {
  const vista = vistaPronta ?? (await montarVista(env.DB, t));
  const png = await gerarImagem(env, htmlChave(vista), { tentarDeNovo });
  if (png) {
    const r = await enviarArquivoNoCanal(env.DISCORD_TOKEN, canal, dados, { nome: 'chave.png', dados: png, tipo: 'image/png' });
    if (r.ok) return true;
  }
  // Plano B: a chave em texto. O aviso vai junto da 1ª parte, se couber nos 2.000 caracteres.
  const textos = textoChave(vista);
  const junto = `${dados.content ?? ''}\n${textos[0]}`;
  const partes = junto.length <= 2000 ? [{ ...dados, content: junto }, ...textos.slice(1).map((c) => ({ content: c }))] : [dados, ...textos.map((c) => ({ content: c }))];
  const r = await enviarNoCanal(env.DISCORD_TOKEN, canal, partes[0]);
  for (const p of partes.slice(1)) await enviarNoCanal(env.DISCORD_TOKEN, canal, p);
  return r.ok;
}
