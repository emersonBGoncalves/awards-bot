import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { criarD1 } from './d1-falso.js';
import { tratar } from '../src/bot.js';
import { sortear, verificarPrazos, montarVista, textoHoras } from '../src/torneio.js';
import { htmlChave, textoChave, nomeFase } from '../src/chave.js';
import worker from '../src/index.js';

const PASTA = new URL('../migrations/', import.meta.url);
const SQL = readdirSync(PASTA)
  .filter((n) => n.endsWith('.sql'))
  .sort()
  .map((n) => readFileSync(new URL(n, PASTA), 'utf8'))
  .join('\n');

const HORA = 3600 * 1000;
let env, ctx, pendentes, discord, fotos, fotoFalha, proximoId;
beforeEach(() => {
  env = {
    DB: criarD1(SQL),
    VOTER_SECRET: 'segredo-de-teste',
    DISCORD_TOKEN: 'bot',
    CLOUDFLARE_BROWSER_TOKEN: 'cf',
    CLOUDFLARE_ACCOUNT_ID: 'conta',
  };
  pendentes = [];
  ctx = { waitUntil: (p) => pendentes.push(p) };
  discord = [];
  fotos = [];
  fotoFalha = false;
  proximoId = 1;
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.includes('api.cloudflare.com')) {
      fotos.push(JSON.parse(init.body));
      if (fotoFalha) return new Response('{"success":false}', { status: 429 });
      return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    let corpo;
    let arquivo = null;
    if (init.body instanceof FormData) {
      corpo = JSON.parse(init.body.get('payload_json'));
      arquivo = init.body.get('files[0]');
    } else corpo = init.body ? JSON.parse(init.body) : null;
    const id = `msg${proximoId++}`;
    discord.push({ url, metodo: init.method ?? 'GET', corpo, arquivo, id });
    return new Response(JSON.stringify({ id }), { status: 200 });
  };
});
const esperar = async () => {
  while (pendentes.length) {
    const p = pendentes;
    pendentes = [];
    await Promise.all(p);
  }
};

const ADMIN = '32';
const base = (user, perms) => ({
  guild_id: 'g1',
  channel_id: 'canal',
  application_id: 'app',
  token: 'tok',
  member: { user: { id: user }, permissions: perms },
});
const cmd = (sub, options = [], user = 'admin') =>
  tratar({ ...base(user, ADMIN), type: 2, data: { name: 'tournament', options: [{ type: 1, name: sub, options }] } }, env, ctx);
const opt = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));
const clique = (custom_id, user, perms = '0', message) =>
  tratar({ ...base(user, perms), type: 3, data: { custom_id }, ...(message ? { message } : {}) }, env, ctx);
const adicionar = (texto) =>
  tratar(
    { ...base('admin', ADMIN), type: 5, data: { custom_id: 'tm:add:1', components: [{ type: 18, component: { type: 4, custom_id: 'nomes', value: texto } }] } },
    env,
    ctx,
  );

/** Mensagens postadas no canal (POST), com ou sem arquivo. */
const postadas = () => discord.filter((d) => d.metodo === 'POST' && d.url.includes('/channels/canal/messages'));
const votacoes = () => postadas().filter((d) => d.corpo.components?.some((l) => l.components.some((b) => b.custom_id?.startsWith('tvotar:'))));
const loteDa = (msg) => Number(msg.corpo.components[0].components[0].custom_id.split(':')[1]);
/**
 * Os botões de voto que a cédula mostra para cada confronto da mensagem: [[lado a, lado b], ...],
 * na ordem da mensagem (custom_id e nome iguais aos da cédula).
 */
const botoesDeVoto = (msg) => {
  const lote = env.DB.banco.prepare('SELECT messages FROM tournament_batches WHERE id = ?').get(loteDa(msg));
  const ids = JSON.parse(lote.messages).find((x) => x.id === msg.id).matches;
  const nome = (id) => env.DB.banco.prepare('SELECT name FROM tournament_entries WHERE id = ?').get(id).name;
  return ids.map((id, k) => {
    const m = env.DB.banco.prepare('SELECT * FROM tournament_matches WHERE id = ?').get(id);
    return ['a', 'b'].map((lado) => ({ custom_id: `tv:${id}:${m.attempt}:${lado}:${k}`, label: nome(lado === 'a' ? m.a_entry : m.b_entry) }));
  });
};
const rodar = (sql, ...args) => env.DB.banco.prepare(sql).all(...args);

async function torneioCom(nomes) {
  await cmd('criar', opt({ nome: 'Multiplayer' }));
  await adicionar(nomes.join('\n'));
}

test('criar pede nome e só deixa um torneio ativo por vez', async () => {
  const r = await cmd('criar', opt({ nome: '  ' }));
  assert.match(r.data.content, /Dê um nome/);
  const ok = await cmd('criar', opt({ nome: 'Jogos multiplayer' }));
  assert.match(ok.data.content, /Torneio \*\*Jogos multiplayer\*\* criado/);
  assert.equal(ok.data.flags, 64);
  const outro = await cmd('criar', opt({ nome: 'Outro' }));
  assert.match(outro.data.content, /Já existe o torneio \*\*Jogos multiplayer\*\*/);
});

test('adicionar, remover e ver os participantes antes de iniciar', async () => {
  assert.match((await cmd('participantes')).data.content, /Ainda não há nenhum torneio/);
  await cmd('criar', opt({ nome: 'Multiplayer' }));
  const form = await cmd('adicionar');
  assert.equal(form.type, 9);
  assert.equal(form.data.custom_id, 'tm:add:1');

  let r = await adicionar('1. Counter-Strike\n- Minecraft\n\nvalorant\nValorant\nMinecraft');
  assert.match(r.data.content, /3 participantes adicionados\. Agora são \*\*3\*\*/);
  r = await adicionar('Minecraft\nRocket League');
  assert.match(r.data.content, /1 participante adicionado \(1 já estava na lista\)\. Agora são \*\*4\*\*/);
  r = await adicionar('minecraft');
  assert.match(r.data.content, /Nenhum nome novo/);

  const lista = (await cmd('participantes')).data.embeds[0];
  assert.equal(lista.description, '1. Counter-Strike\n2. Minecraft\n3. valorant\n4. Rocket League');
  assert.deepEqual(lista.fields.map((f) => f.value), ['📝 Rascunho', '4', '2 fases']);

  const sugestoes = await tratar(
    { ...base('admin', ADMIN), type: 4, data: { name: 'tournament', options: [{ type: 1, name: 'remover', options: [{ name: 'participante', value: 'cra', focused: true }] }] } },
    env,
    ctx,
  );
  assert.deepEqual(sugestoes.data.choices, [{ name: 'Minecraft', value: '2' }]);
  r = await cmd('remover', opt({ participante: '2' }));
  assert.match(r.data.content, /\*\*Minecraft\*\* saiu do torneio\. Agora são \*\*3\*\*/);
  r = await cmd('remover', opt({ participante: 'VALORANT' }));
  assert.match(r.data.content, /\*\*valorant\*\* saiu/);
  r = await cmd('remover', opt({ participante: 'Halo' }));
  assert.match(r.data.content, /Não achei esse participante/);
  const depois = (await cmd('participantes')).data.embeds[0];
  assert.equal(depois.description, '1. Counter-Strike\n2. Rocket League');
});

test('o sorteio põe todo mundo uma vez e espalha quem passa direto', () => {
  for (let n = 2; n <= 128; n++) {
    const ids = Array.from({ length: n }, (_, k) => k + 1);
    const { tamanho, fases, byes, confrontos } = sortear(ids);
    assert.ok(tamanho >= n && tamanho < 2 * n && 2 ** fases === tamanho, `tamanho para ${n}`);
    assert.equal(byes, tamanho - n);
    const primeira = confrontos.filter((c) => c.round === 0);
    assert.equal(primeira.length, tamanho / 2);
    const nomes = primeira.flatMap((c) => [c.a, c.b]).filter(Boolean).sort((x, y) => x - y);
    assert.deepEqual(nomes, ids);
    assert.equal(primeira.filter((c) => c.bye).length, byes);
    assert.equal(confrontos.length, tamanho - 1);
    // Ninguém passa direto para enfrentar ninguém: todo confronto da 2ª fase tem no máximo 1 "passa direto"... ou 2 quando sobram muitos.
    for (const c of primeira.filter((c) => c.bye)) assert.equal(c.winner, c.a);
  }
});

test('nomes das fases e duração em texto', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((r) => nomeFase(64, r)), ['1ª fase', '2ª fase', 'Oitavas', 'Quartas', 'Semifinal', 'Final']);
  assert.equal(textoHoras(12), '12 horas');
  assert.equal(textoHoras(0.5), '30 minutos');
  assert.equal(textoHoras(1.5), '1 hora e 30 minutos');
});

test('torneio completo: lotes por fase, voto secreto, empate decidido por quem organiza e campeão', async () => {
  await torneioCom(['Counter-Strike', 'Minecraft', 'Valorant', 'Rocket League', 'Fall Guys']);
  assert.match((await cmd('iniciar', opt({ confrontos: 0, horas: 1 }))).data.content, /pelo menos 1/);

  const inicio = await cmd('iniciar', opt({ confrontos: 2, horas: 1 }));
  assert.match(inicio.data.content, /^@here 🏆 O torneio \*\*Multiplayer\*\* começou!/);
  assert.deepEqual(inicio.data.allowed_mentions, { parse: ['everyone'] });
  assert.match(inicio.data.embeds[0].description, /5 participantes\*\*, chave sorteada agora \(3 fases\)/);
  assert.match(inicio.data.embeds[0].description, /3 participantes passam direto/);
  assert.match(inicio.data.embeds[0].description, /lotes de até \*\*2 confrontos\*\*.*por \*\*1 hora\*\*/);
  await esperar();
  assert.match((await cmd('adicionar')).data.content, /já começou/);

  // Com 5 na chave de 8: 3 passam direto e sobra 1 confronto na 1ª fase. O lote respeita a fase: só ele.
  const comImagem = postadas().filter((d) => d.arquivo);
  assert.equal(comImagem.length, 1, 'a chave sai como imagem');
  assert.equal(comImagem[0].arquivo.name, 'chave.png');
  assert.equal(fotos.length, 1);
  assert.match(fotos[0].html, /Multiplayer/);
  let lote = votacoes();
  assert.equal(lote.length, 1);
  assert.equal(lote[0].corpo.content, undefined, 'o 1º lote não chama o @here de novo');
  assert.equal(botoesDeVoto(lote[0]).length, 1);
  assert.match(lote[0].corpo.embeds[0].title, /Quartas · lote 1/);

  // No canal: a lista de confrontos e um botão 🗳️ Votar (como no /awards).
  let [a, b] = botoesDeVoto(lote[0])[0];
  assert.match(lote[0].corpo.embeds[0].description, new RegExp(`\\*\\*1\\.\\*\\* ${a.label} ⚔️ ${b.label}`));
  assert.match(lote[0].corpo.embeds[0].description, /👥 Ninguém votou ainda\./);
  assert.deepEqual(lote[0].corpo.components[0].components.map((x) => x.label), ['🗳️ Votar']);

  // A cédula é só de quem clicou: um confronto por vez, com os dois lados como botões.
  discord = [];
  let r = await clique(lote[0].corpo.components[0].components[0].custom_id, 'ana');
  assert.equal(r.type, 4);
  assert.equal(r.data.flags, 64);
  assert.match(r.data.embeds[0].description, new RegExp(`Confronto 1 de 1\\*\\*\\n\\n## ${a.label} ⚔️ ${b.label}`));
  assert.deepEqual(r.data.components[0].components.map((x) => [x.label, x.style]), [[a.label, 1], [b.label, 1]]);
  // Votar: o voto fica em verde (na revisão, já que era o único confronto) e o canal ganha o contador.
  r = await clique(r.data.components[0].components[0].custom_id, 'ana');
  assert.equal(r.type, 7);
  assert.match(r.data.embeds[0].title, /Seus votos/);
  assert.match(r.data.embeds[0].description, new RegExp(`\\*\\*1\\.\\*\\* ✅ \\*\\*${a.label}\\*\\* x ${b.label}`));
  assert.match(r.data.embeds[0].description, /Pronto! Você votou em todos/);
  await esperar();
  const contador = discord.find((d) => d.metodo === 'PATCH' && d.url.endsWith(`/messages/${lote[0].id}`));
  assert.match(contador.corpo.embeds[0].description, /👥 1 pessoa já votou\./);
  assert.equal(contador.corpo.components, undefined, 'a edição não mexe no botão');
  // Voltar ao confronto: o voto aparece em verde e dá para trocar.
  r = await clique(`tvn:${loteDa(lote[0])}:0`, 'ana');
  assert.deepEqual(r.data.components[0].components.map((x) => [x.label, x.style]), [[`✅ ${a.label}`, 3], [b.label, 2]]);
  assert.match(r.data.embeds[0].description, new RegExp(`✅ Seu voto: \\*\\*${a.label}\\*\\*`));
  r = await clique(r.data.components[0].components[1].custom_id, 'ana');
  assert.match(r.data.embeds[0].description, new RegExp(`${a.label} x \\*\\*${b.label}\\*\\* ✅`));
  await esperar();
  await clique(b.custom_id, 'bia');
  await clique(a.custom_id, 'caio');
  const votos = rodar('SELECT voter, choice FROM tournament_votes');
  assert.equal(votos.length, 3);
  assert.ok(votos.every((v) => /^[0-9a-f]{64}$/.test(v.voter)));
  assert.deepEqual(votos.map((v) => v.choice).sort(), ['a', 'b', 'b']);

  // O cron fecha o lote vencido; o próximo lote abre só com a 2ª fase.
  discord = [];
  await verificarPrazos(env, Date.now() - 1); // nada venceu ainda
  assert.equal(discord.length, 0);
  let agora = Date.now() + 2 * HORA;
  await verificarPrazos(env, agora);
  assert.match((await clique(a.custom_id, 'dani')).data.content, /já fechou/);
  const edicao = discord.find((d) => d.metodo === 'PATCH');
  assert.deepEqual(edicao.corpo.components, [], 'a votação perde os botões');
  assert.match(edicao.corpo.embeds[0].description, new RegExp(`\\*\\*1\\.\\*\\* ${a.label} 1 x 2 \\*\\*${b.label}\\*\\* ✅`));
  const resumo = postadas().find((d) => /lote 1 fechado/.test(d.corpo.embeds?.[0]?.title ?? ''));
  assert.equal(resumo.corpo.embeds[0].footer.text, '3 pessoas votaram neste lote');
  lote = votacoes();
  assert.equal(lote.length, 1);
  assert.match(lote[0].corpo.content, /^@here 🗳️ Novo lote do \*\*Multiplayer\*\* aberto: Semifinal, 2 confrontos!/);
  const semis = botoesDeVoto(lote[0]);
  assert.equal(semis.length, 2);

  // Semifinal: um confronto decidido, o outro empata.
  await clique(semis[0][0].custom_id, 'ana');
  await clique(semis[0][0].custom_id, 'bia');
  await clique(semis[1][0].custom_id, 'ana');
  await clique(semis[1][1].custom_id, 'bia');
  discord = [];
  agora += 2 * HORA;
  await verificarPrazos(env, agora);
  assert.equal(votacoes().length, 0, 'com o empate pendente não há outro confronto para abrir na fase');
  const empate = postadas().find((d) => /Empate/.test(d.corpo.content ?? ''));
  assert.match(empate.corpo.content, /<@admin>, quem organiza decide/);
  assert.deepEqual(empate.corpo.allowed_mentions, { users: ['admin'] });
  const [revotar, passaA] = empate.corpo.components[0].components;
  assert.equal(revotar.label, '🔁 Revotar');
  assert.match((await cmd('fechar')).data.content, /1 empate esperando/);

  // Só quem organiza decide; revotar abre um lote só com o empate.
  assert.match((await clique(revotar.custom_id, 'bia')).data.content, /Só quem organiza/);
  discord = [];
  r = await clique(revotar.custom_id, 'admin', ADMIN, { content: empate.corpo.content });
  assert.equal(r.type, 7);
  assert.match(r.data.content, /🔁 Vai ser \*\*revotado\*\*/);
  assert.doesNotMatch(r.data.content, /👉/);
  await esperar();
  lote = votacoes();
  assert.equal(lote.length, 1);
  const revoto = botoesDeVoto(lote[0]);
  assert.equal(revoto.length, 1);
  assert.match(lote[0].corpo.embeds[0].description, /🔁 revotação/);
  assert.match(revoto[0][0].custom_id, /:1:a:0$/, 'nova tentativa, votos separados');

  // Revotação empata de novo; agora quem organiza escolhe quem passa: a final abre.
  discord = [];
  agora += 2 * HORA;
  await verificarPrazos(env, agora);
  const empate2 = postadas().find((d) => /Empate/.test(d.corpo.content ?? ''));
  assert.match(empate2.corpo.content, /0 x 0/);
  const escolha = empate2.corpo.components[0].components[1];
  discord = [];
  r = await clique(escolha.custom_id, 'admin', ADMIN, { content: empate2.corpo.content });
  assert.match(r.data.content, /✅ \*\*.+\*\* passa \(escolha de <@admin>\)/);
  assert.equal((await clique(escolha.custom_id, 'admin', ADMIN, { content: empate2.corpo.content })).data.components.length, 0, 'clique duplo não decide de novo');
  await esperar();
  lote = votacoes();
  assert.equal(lote.length, 1);
  assert.match(lote[0].corpo.embeds[0].title, /Final · lote 4/);
  const final = botoesDeVoto(lote[0])[0];

  // Final: campeão anunciado com @here e a chave dourada.
  await clique(final[1].custom_id, 'ana');
  discord = [];
  fotos = [];
  agora += 2 * HORA;
  await verificarPrazos(env, agora);
  const fim = postadas().find((d) => /acabou/.test(d.corpo.content ?? ''));
  assert.match(fim.corpo.content, new RegExp(`^@here 🏆 O torneio \\*\\*Multiplayer\\*\\* acabou! O campeão é \\*\\*${final[1].label}\\*\\*`));
  assert.ok(fim.arquivo);
  assert.match(fotos[0].html, /CAMPEÃO/);
  assert.equal(rodar("SELECT status FROM tournaments")[0].status, 'encerrado');
  assert.match((await cmd('fechar')).data.content, /já acabou/);
  assert.match((await cmd('criar', opt({ nome: 'Próximo' }))).data.content, /criado/, 'depois de acabar, pode criar outro');
});

test('lote fechado na mão, revotação de quem passou e chave em texto quando a imagem falha', async () => {
  await torneioCom(['A', 'B', 'C', 'D']);
  fotoFalha = true;
  await cmd('iniciar', opt({ confrontos: 5, horas: 0.5 }));
  await esperar();
  const texto = postadas().find((d) => /```ansi/.test(d.corpo.content ?? ''));
  assert.match(texto.corpo.content, /^🗺️ A chave sorteada do \*\*Multiplayer\*\*:\n\*\*Multiplayer\*\*\n```ansi\n/);
  assert.equal(botoesDeVoto(votacoes()[0]).length, 2, 'lote de 5, mas a 1ª fase só tem 2 confrontos');

  // Cédula com 2 confrontos: votar no 1º leva sozinho ao 2º; votar no último leva à revisão.
  const loteId = loteDa(votacoes()[0]);
  let tela = await clique(`tvotar:${loteId}`, 'bia');
  assert.match(tela.data.embeds[0].description, /Confronto 1 de 2/);
  assert.equal(tela.data.components[1].components[0].disabled, true, 'não tem anterior no 1º');
  tela = await clique(tela.data.components[0].components[1].custom_id, 'bia');
  assert.match(tela.data.embeds[0].description, /Confronto 2 de 2[\s\S]*Falta 1 confronto sem voto/);
  tela = await clique(`tvr:${loteId}`, 'bia');
  assert.match(tela.data.embeds[0].description, /\*\*2\.\*\* .* · \*sem voto\*/);
  assert.equal(tela.data.components[0].components[0].type, 3, 'menu para ir a um confronto');
  assert.match(tela.data.components[0].components[0].options[0].description, /^Seu voto: /);
  tela = await tratar({ ...base('bia', '0'), type: 3, data: { custom_id: `tvi:${loteId}`, values: ['1'] } }, env, ctx);
  assert.match(tela.data.embeds[0].description, /Confronto 2 de 2/);
  tela = await clique(tela.data.components[0].components[0].custom_id, 'bia');
  assert.match(tela.data.embeds[0].title, /Seus votos/);
  assert.match(tela.data.embeds[0].description, /Pronto! Você votou em todos/);
  await esperar();
  rodar('DELETE FROM tournament_votes'); // daqui para baixo, só os votos da ana

  for (const [x] of botoesDeVoto(votacoes()[0])) await clique(x.custom_id, 'ana');
  discord = [];
  const r = await cmd('fechar');
  assert.match(r.data.content, /Fechando o lote 1/);
  await esperar();
  assert.equal(votacoes().length, 1);
  assert.match(votacoes()[0].corpo.embeds[0].title, /Final · lote 2/);
  const outra = await cmd('fechar');
  assert.match(outra.data.content, /Fechando o lote 2/);
  await esperar();
  assert.equal(rodar("SELECT status FROM tournament_matches WHERE round = 1")[0].status, 'empate');
});

test('chave: imagem e texto para todos os tamanhos, cabendo nas mensagens do Discord', async () => {
  for (const n of [2, 3, 7, 16, 17, 64, 100, 128]) {
    env.DB = criarD1(SQL);
    await torneioCom(Array.from({ length: n }, (_, k) => `Jogo número ${k + 1}`));
    await cmd('iniciar', opt({ confrontos: 3, horas: 1 }));
    await esperar();
    const t = rodar('SELECT * FROM tournaments')[0];
    const vista = await montarVista(env.DB, t);
    const { html, largura, altura } = htmlChave(vista);
    assert.ok(largura >= 1000 && altura >= 900, `tamanho da imagem para ${n}`);
    assert.ok(html.includes('EM ANDAMENTO') && html.includes('votando'), `estado em andamento para ${n}`);
    for (const msg of textoChave(vista)) assert.ok(msg.length <= 1990, `texto de ${msg.length} caracteres para ${n}`);
  }
});

test('o cron do Worker fecha os lotes vencidos', async () => {
  await torneioCom(['A', 'B']);
  await cmd('iniciar', opt({ confrontos: 1, horas: 1 }));
  await esperar();
  const promessas = [];
  await worker.scheduled({ scheduledTime: Date.now() + 2 * HORA }, env, { waitUntil: (p) => promessas.push(p) });
  await Promise.all(promessas);
  assert.equal(rodar("SELECT status FROM tournament_batches")[0].status, 'fechado');
});

test('apagar pede confirmação e só quem organiza confirma', async () => {
  await torneioCom(['A', 'B', 'C']);
  const r = await cmd('apagar');
  const botao = r.data.components[0].components[0];
  assert.equal(botao.custom_id, 'tapagar:1');
  assert.match((await clique(botao.custom_id, 'bia')).data.content, /Só quem organiza/);
  assert.match((await clique(botao.custom_id, 'admin', ADMIN)).data.content, /apagado/);
  assert.equal(rodar('SELECT COUNT(*) AS n FROM tournament_entries')[0].n, 0);
});
