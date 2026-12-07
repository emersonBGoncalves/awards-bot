import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { criarD1 } from './d1-falso.js';
import { tratar, anoAtual } from '../src/bot.js';
import worker from '../src/index.js';

const SQL = readFileSync(new URL('../migrations/0001_inicial.sql', import.meta.url), 'utf8');

let env, ctx, pendentes, enviados;
beforeEach(() => {
  env = { DB: criarD1(SQL), VOTER_SECRET: 'segredo-de-teste' };
  pendentes = [];
  ctx = { waitUntil: (p) => pendentes.push(p) };
  enviados = [];
  globalThis.fetch = async (url, init = {}) => {
    enviados.push({ url: String(url), corpo: JSON.parse(init.body) });
    return new Response('{}', { status: 200 });
  };
});
const esperarEnvios = async () => {
  await Promise.all(pendentes);
  pendentes = [];
};

const ADMIN = '32';
const base = (user, perms) => ({
  guild_id: 'g1',
  channel_id: 'c1',
  application_id: 'app',
  token: 'tok',
  member: { user: { id: user }, permissions: perms },
});
const cmd = (sub, options = [], user = 'admin') =>
  tratar({ ...base(user, ADMIN), type: 2, data: { name: 'awards', options: [{ type: 1, name: sub, options }] } }, env, ctx);
const clique = (custom_id, user, values, perms = '0') =>
  tratar({ ...base(user, perms), type: 3, data: { custom_id, values } }, env, ctx);
const enviarModal = (custom_id, components, resolved) =>
  tratar({ ...base('admin', ADMIN), type: 5, data: { custom_id, components, resolved } }, env, ctx);
const perguntas = (texto) => enviarModal('m:cat:1', [{ type: 18, component: { type: 4, custom_id: 'texto', value: texto } }]);
/** Envia a tela de indicados: nomes escritos e pessoas pelo @ ({ id: apelido }). */
const indicados = (alvo, nomes, pessoas = {}) =>
  enviarModal(
    `m:ind:1:${alvo}`,
    [
      { type: 18, component: { type: 5, custom_id: 'pessoas', values: Object.keys(pessoas) } },
      { type: 18, component: { type: 4, custom_id: 'nomes', value: nomes } },
    ],
    {
      users: Object.fromEntries(Object.keys(pessoas).map((id) => [id, { id, username: `user${id}` }])),
      members: Object.fromEntries(Object.entries(pessoas).map(([id, nick]) => [id, { nick }])),
    },
  );
const idCategoria = async (titulo) => (await env.DB.prepare('SELECT id FROM categories WHERE title = ?').bind(titulo).first()).id;

async function prepararAwards() {
  await cmd('criar', [{ name: 'nome', value: 'Awards 2026' }]);
  await perguntas('"Amigo" mais animado do ano\n"Amigo" mais otaku do ano\n"Amigo" AFK do ano');
  // Quem vota precisa ser indicado pelo @: cada eleitor do teste é um indicado.
  await indicados('g', '', { ana: 'Emerson', bia: 'Vitor', caio: 'Tio A', duda: 'Daniel', edu: 'Edrick', eva: 'Lima' });
  const r = await cmd('abrir');
  assert.equal(r.type, 4);
  assert.equal(r.data.components[0].components[0].custom_id, 'votar:1');
}

/** Vota pela interface, escolhendo pelo nome que aparece no menu, e confirma. */
async function votarTudo(user, escolhas, confirmar = true) {
  let tela = await clique('votar:1', user);
  assert.equal(tela.data.flags, 64, 'a tela de voto tem de ser efêmera');
  for (const nome of escolhas) {
    const menu = tela.data.components[0].components[0];
    const opcao = menu.options.find((o) => o.label === nome);
    assert.ok(opcao, `"${nome}" não está entre as opções: ${menu.options.map((o) => o.label)}`);
    tela = await clique(menu.custom_id, user, [opcao.value]);
    assert.equal(tela.type, 7);
  }
  assert.match(tela.data.embeds[0].title, /Seus votos/);
  if (confirmar) {
    const ok = await clique(tela.data.components[1].components[0].custom_id, user);
    assert.match(ok.data.embeds[0].title, /confirmados/);
  }
  return tela;
}

/** Clica em "Revelar próximo" até o fim e devolve os cartões e o resumo. */
async function revelarTudoUmPorUm() {
  const cartoes = [];
  let mensagens = [];
  for (let k = 0; k < 50; k++) {
    enviados = [];
    const r = await clique('rev:prox:1', 'admin', undefined, ADMIN);
    assert.equal(r.type, 7);
    await esperarEnvios();
    if (!enviados.length) break;
    cartoes.push(enviados[0].corpo);
    mensagens = enviados.slice(1).map((m) => m.corpo.content);
    if (!enviados[0].corpo.components?.length) break;
  }
  return { cartoes, resumo: mensagens.join('\n') };
}

test('ping do Discord', async () => {
  assert.deepEqual(await tratar({ type: 1 }, env, ctx), { type: 1 });
});

test('primeiro Awards já vem com as 20 perguntas de sempre; indicados abrem vazios', async () => {
  const criado = await cmd('criar'); // sem nome: "Awards" + o ano atual
  assert.match(criado.data.content, new RegExp(`\\*\\*Awards ${anoAtual()}\\*\\* criado`));
  assert.match(criado.data.content, /Já cadastrei as \*\*20 perguntas\*\*/);
  assert.equal(anoAtual(new Date('2027-01-01T01:00:00Z')), 2026, 'virada do ano no horário de Brasília');
  const ver = await cmd('ver');
  assert.match(ver.data.embeds[0].description, /Perguntas \(20\)\*\*\n1\. "Amigo" revelação do ano/);
  const cat = await cmd('categorias');
  assert.equal(cat.type, 9);
  assert.match(cat.data.components[0].component.value, /"Amigo" mais xorume do ano/);
  const ind = await cmd('indicados');
  assert.equal(ind.data.components[0].component.type, 5, 'campo de escolher pelo @');
  assert.equal(ind.data.components[0].component.default_values, undefined);
  assert.equal(ind.data.components[1].component.value, undefined);
});

test('indicados pelo @ e por nome, com lista própria numa pergunta', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards 2026' }]);
  await perguntas('Mais animado\nMais AFK');
  const r = await indicados('g', 'Tio A\nmatheus', { 111: 'Matheus', 222: 'Vitor' });
  assert.match(r.data.content, /Lista geral com \*\*3\*\* indicados: <@111> · Tio A · <@222>/, 'nome repetido do @ não duplica');

  const afk = await idCategoria('Mais AFK');
  const sugestoes = await tratar(
    { ...base('admin', ADMIN), type: 4, data: { options: [{ name: 'indicados', options: [{ name: 'categoria', value: 'afk', focused: true }] }] } },
    env,
    ctx,
  );
  assert.deepEqual(sugestoes.data.choices, [{ name: '2. Mais AFK', value: String(afk) }]);

  // A tela da pergunta começa com a lista geral, já com os @ marcados.
  const tela = await cmd('indicados', [{ name: 'categoria', value: String(afk) }]);
  assert.deepEqual(tela.data.components[0].component.default_values, [{ id: '111', type: 'user' }, { id: '222', type: 'user' }]);
  assert.equal(tela.data.components[1].component.value, 'Tio A');

  const propria = await indicados(afk, 'Daniel', { 111: 'Matheus' });
  assert.match(propria.data.content, /lista própria com \*\*2\*\*/);
  const igual = await indicados(afk, 'Tio A', { 111: 'Matheus', 222: 'Vitor' });
  assert.match(igual.data.content, /voltou a usar a lista geral/);
  await indicados(afk, 'Daniel', { 111: 'Matheus' });

  await cmd('abrir');
  await votarTudo('111', ['Matheus', 'Matheus']);
  const t = await votarTudo('222', ['Vitor', 'Daniel'], false);
  assert.ok(t);

  await cmd('revelar');
  const { cartoes, resumo } = await revelarTudoUmPorUm();
  assert.match(cartoes[0].embeds[0].description, /# 🏆 Matheus\n<@111> · \*\*1 voto\*\*/);
  // Matheus ganhou nas duas perguntas, mesmo sendo linhas diferentes da lista: o @ é o mesmo.
  assert.match(cartoes.at(-1).embeds[0].description, /# 👑 Matheus\n<@111> · \*\*2 prêmios\*\*/);
  assert.match(resumo, /foi para: 🏆 \*\*\*<@111>\*\*\* com \*\*2\*\* prêmios/);
});

test('votação completa: secreta, só conta quem confirmou, e revela no formato certo', async () => {
  await prepararAwards();
  await votarTudo('ana', ['Emerson', 'Vitor', 'Daniel']);
  await votarTudo('bia', ['Emerson', 'Tio A', 'Daniel']);
  await votarTudo('caio', ['Vitor', 'Vitor', 'Emerson']);
  await votarTudo('duda', ['Emerson', 'Tio A', 'Emerson']);
  await votarTudo('edu', ['Daniel', 'Daniel', 'Daniel'], false); // não confirmou: não conta

  const status = await cmd('status');
  assert.match(status.data.content, /\*\*4\*\* pessoas confirmaram/);
  assert.match(status.data.content, /\*\*1\*\* começou e ainda não confirmou/);

  // O banco não guarda o ID de ninguém.
  const eleitores = (await env.DB.prepare('SELECT DISTINCT voter FROM votes').all()).results.map((r) => r.voter);
  assert.equal(eleitores.length, 5);
  for (const v of eleitores) assert.match(v, /^[0-9a-f]{64}$/);

  // Mudar de ideia depois de confirmar: volta para a revisão e vale na hora.
  await clique('votar:1', 'caio');
  const id = async (nome) => String((await env.DB.prepare('SELECT id FROM nominees WHERE name = ?').bind(nome).first()).id);
  const mudou = await clique('v:1:0', 'caio', [await id('Emerson')]);
  assert.match(mudou.data.embeds[0].description, /já estão confirmados/);
  await clique('v:1:0', 'caio', [await id('Vitor')]);

  const fechou = await cmd('encerrar');
  assert.match(fechou.data.content, /há 2 empates/);
  assert.match(fechou.data.content, /deixa empatado mesmo/);

  // Quem não organiza não revela.
  const intro = await cmd('revelar');
  assert.match(intro.data.embeds[0].description, /4 pessoas votaram/);
  const negado = await clique('rev:prox:1', 'ana');
  assert.equal(negado.data.flags, 64);

  const { cartoes, resumo } = await revelarTudoUmPorUm();
  assert.equal(cartoes.length, 5, '3 perguntas, o "E..." e o prêmio final');
  assert.equal(cartoes[0].embeds[0].title, '"Amigo" mais animado do ano');
  assert.match(cartoes[0].embeds[0].description, /# 🏆 Emerson\n<@ana> · \*\*3 votos\*\*/);
  assert.match(cartoes[0].embeds[0].description, /▸ Vitor · 1/);
  assert.match(cartoes[1].embeds[0].description, /Tio A & Vitor\n\*\*Empate!\*\* 2 votos para cada\n<@caio> <@bia>/);
  assert.match(cartoes[3].embeds[0].description, /^# E\.\.\./);
  assert.match(cartoes[4].embeds[0].description, /# 👑 Emerson\n<@ana> · \*\*2 prêmios\*\*/);
  assert.deepEqual(cartoes[4].components, [], 'o último cartão não tem botões');

  assert.equal(
    resumo,
    [
      '📜 **Awards 2026: resultado completo**',
      '',
      'Resultados',
      `O prêmio de ***'"Amigo" mais animado do ano'*** foi para: 🏆 ***<@ana>*** com **3** votos`,
      `O prêmio de ***'"Amigo" mais otaku do ano'*** foi para: 🏆 ***<@caio> / <@bia>*** - Empate - **2 / 2** votos`,
      `O prêmio de ***'"Amigo" AFK do ano'*** foi para: 🏆 ***<@duda> / <@ana>*** - Empate - **2 / 2** votos`,
      'E...',
      `O prêmio de ***'Melhor "amigo" do ano'*** foi para: 🏆 ***<@ana>*** com **2** prêmios`,
    ].join('\n'),
  );

  const deNovo = await cmd('revelar');
  assert.match(deNovo.data.content, /já foram revelados/);
});

test('desempate: revota só entre os empatados, e depois o prêmio final', async () => {
  await prepararAwards();
  await votarTudo('ana', ['Emerson', 'Vitor', 'Daniel']);
  await votarTudo('bia', ['Vitor', 'Tio A', 'Emerson']);
  await cmd('encerrar');

  const r1 = await cmd('desempate');
  assert.match(r1.data.embeds[0].description, /Deu empate em 3 perguntas/);
  assert.match(r1.data.embeds[0].description, /<@ana> x <@bia>/);

  // A tela do desempate só tem as perguntas empatadas e só os empatados.
  const tela = await clique('votar:1', 'caio');
  assert.match(tela.data.embeds[0].author.name, /Desempate/);
  assert.deepEqual(tela.data.components[0].components[0].options.map((o) => o.label), ['Emerson', 'Vitor']);
  await votarTudo('caio', ['Vitor', 'Tio A', 'Daniel']);
  await votarTudo('ana', ['Vitor', 'Tio A', 'Emerson']);
  const st = await cmd('status');
  assert.match(st.data.content, /desempate 1/);
  const fim1 = await cmd('encerrar');
  // Animado: Vitor; otaku: Tio A; AFK: empatou de novo (Daniel 1 x Emerson 1).
  assert.match(fim1.data.content, /há 1 empate/);

  await cmd('desempate');
  await votarTudo('duda', ['Emerson']);
  const fim2 = await cmd('encerrar');
  // Agora Vitor, Tio A e Emerson têm 1 prêmio cada: o prêmio final empatou.
  assert.match(fim2.data.content, /no prêmio final/);

  await cmd('desempate');
  const telaFinal = await clique('votar:1', 'eva');
  assert.equal(telaFinal.data.embeds[0].title, 'Melhor "amigo" do ano');
  await votarTudo('eva', ['Tio A']);
  const fim3 = await cmd('encerrar');
  assert.match(fim3.data.content, /esperar a revelação/);
  const semEmpate = await cmd('desempate');
  assert.match(semEmpate.data.content, /Não há nenhum empate/);

  await cmd('revelar');
  const { cartoes, resumo } = await revelarTudoUmPorUm();
  assert.match(cartoes[0].embeds[0].description, /# 🏆 Vitor\n<@bia> · \*\*1 voto\*\*\n⚖️ Desempate: Vitor 2 x Emerson 0/);
  // AFK empatou na 1ª rodada de desempate e foi decidido na 2ª.
  assert.match(cartoes[2].embeds[0].description, /# 🏆 Emerson\n<@ana> · \*\*1 voto\*\*\n⚖️ Desempate: Emerson 1 x Daniel 0/);
  assert.match(cartoes[4].embeds[0].description, /# 👑 Tio A[\s\S]*⚖️ Desempate: Tio A 1 x/);
  assert.match(resumo, /🏆 \*\*\*<@bia>\*\*\* com \*\*1\*\* voto - Desempate - \*\*2 x 0\*\*/);
  assert.match(resumo, /'Melhor "amigo" do ano'\*\*\* foi para: 🏆 \*\*\*<@caio>\*\*\* com \*\*1\*\* prêmio - Desempate/);
});

test('revelar tudo de uma vez agrupa os cartões e manda o resumo', async () => {
  await prepararAwards();
  await votarTudo('ana', ['Emerson', 'Vitor', 'Daniel']);
  await cmd('revelar');
  await clique('rev:prox:1', 'admin', undefined, ADMIN);
  await esperarEnvios();
  enviados = [];
  await clique('rev:tudo:1', 'admin', undefined, ADMIN);
  await esperarEnvios();
  assert.equal(enviados[0].corpo.embeds.length, 4, 'otaku, AFK, E... e prêmio final');
  assert.match(enviados.at(-1).corpo.content, /Melhor "amigo" do ano/);
  const tarde = await cmd('desempate');
  assert.match(tarde.data.content, /revelação já começou/);
});

test('abrir lista todos os indicados de todas as perguntas, sem repetir', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards 2026' }]);
  await perguntas('Mais animado\nMais AFK');
  await indicados('g', 'Tio A', { 111: 'Matheus' });
  await indicados(await idCategoria('Mais AFK'), 'Daniel\ntio a', { 111: 'Matheus' });
  const r = await cmd('abrir');
  assert.match(r.data.embeds[0].description, /\*\*👥 Indicados \(3\)\*\*\nDaniel · <@111> · Tio A$/);
  assert.match(r.data.embeds[0].description, /\*\*3 indicados\*\*/);
});

test('encerrar com canal de destino: aviso, revelação e resumo saem lá', async () => {
  env.DISCORD_TOKEN = 'token-falso';
  await prepararAwards();
  await votarTudo('ana', ['Emerson', 'Vitor', 'Daniel']);

  // Sem permissão no canal: avisa e NÃO fecha a votação.
  globalThis.fetch = async () => new Response('{"message":"Missing Access"}', { status: 403 });
  const negado = await cmd('encerrar', [{ name: 'canal', value: 'c-resultados' }]);
  assert.match(negado.data.content, /Não consigo escrever em <#c-resultados>/);
  assert.equal((await env.DB.prepare('SELECT status FROM awards').first()).status, 'aberto');

  const noCanal = [];
  globalThis.fetch = async (url, init = {}) => {
    const corpo = JSON.parse(init.body);
    if (String(url).includes('/channels/c-resultados/messages')) noCanal.push(corpo);
    else enviados.push({ url: String(url), corpo });
    return new Response('{}', { status: 200 });
  };
  const fechou = await cmd('encerrar', [{ name: 'canal', value: 'c-resultados' }]);
  assert.equal(fechou.data.flags, 64);
  assert.match(fechou.data.content, /aviso foi para <#c-resultados>/);
  assert.match(noCanal[0].content, /encerrado com \*\*1\*\* voto confirmado/);

  const rev = await cmd('revelar');
  assert.match(rev.data.content, /botões estão para <#c-resultados>/);
  assert.equal(noCanal[1].components[0].components[0].custom_id, 'rev:prox:1');

  const res = await cmd('resumo');
  assert.match(res.data.content, /resumo foi para <#c-resultados>/);
  await esperarEnvios();
  assert.match(noCanal[2].content, /resultado completo/);
});

test('apagar deixa escolher qual Awards e só apaga depois do botão', async () => {
  await prepararAwards();
  await cmd('encerrar');
  await cmd('criar', [{ name: 'nome', value: 'Awards 2027' }]);
  const lista = await tratar(
    { ...base('admin', ADMIN), type: 4, data: { options: [{ name: 'apagar', options: [{ name: 'awards', value: '', focused: true }] }] } },
    env,
    ctx,
  );
  assert.deepEqual(lista.data.choices.map((c) => c.name), ['Awards 2027 · 📝 Rascunho', 'Awards 2026 · 🔒 Encerrado']);

  const pergunta = await cmd('apagar', [{ name: 'awards', value: '1' }]);
  assert.match(pergunta.data.content, /Apagar o \*\*Awards 2026\*\*/);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM awards').first()).n, 2, 'nada some antes do botão');
  await clique('apagar:1', 'admin', undefined, ADMIN);
  const restam = (await env.DB.prepare('SELECT name FROM awards').all()).results.map((r) => r.name);
  assert.deepEqual(restam, ['Awards 2027']);
});

test('só os indicados (pelo @) podem votar', async () => {
  await cmd('criar');
  await perguntas('Mais animado\nMais AFK');
  await indicados('g', 'Fuzeto');
  const semNinguem = await cmd('abrir');
  assert.match(semNinguem.data.content, /Só os indicados marcados pelo \*\*@\*\* podem votar/);

  // "Tio A" escrito à mão na lista da pergunta é a mesma pessoa que o @ com esse apelido na lista geral.
  const salvo = await indicados('g', 'Fuzeto', { 111: 'Tio A', 222: 'Vitor' });
  assert.match(salvo.data.content, /Sem @, não vão poder votar:\*\* Fuzeto/);
  await indicados(await idCategoria('Mais AFK'), 'Tio A\nFuzeto');
  const ver = await cmd('ver');
  assert.equal(ver.data.embeds[0].fields[1].value, 'Fuzeto');

  const aberto = await cmd('abrir');
  assert.match(aberto.data.embeds[0].description, /Só os indicados podem votar/);
  const estranho = await clique('votar:1', '999');
  assert.equal(estranho.data.flags, 64);
  assert.match(estranho.data.content, /Só os indicados do Awards podem votar/);

  await votarTudo('111', ['Tio A', 'Tio A']);
  await cmd('revelar');
  const { cartoes } = await revelarTudoUmPorUm();
  // Os dois prêmios contam para a mesma pessoa, mesmo vindo de uma linha @ e de um nome escrito.
  assert.match(cartoes.at(-1).embeds[0].description, /# 👑 Tio A\n<@111> · \*\*2 prêmios\*\*/);
});

test('votar depois de encerrar é recusado', async () => {
  await prepararAwards();
  await cmd('encerrar');
  const r = await clique('votar:1', 'ana');
  assert.match(r.data.content, /encerrada/);
});

test('novo Awards copia perguntas e indicados (com as listas próprias) do anterior', async () => {
  await prepararAwards();
  await cmd('encerrar');
  await cmd('criar', [{ name: 'nome', value: 'Awards 2027' }]);
  const ver = await cmd('ver');
  assert.match(ver.data.embeds[0].description, /Perguntas \(3\)/);
  assert.equal(ver.data.embeds[0].fields[0].name, 'Indicados da lista geral (6)');
});

test('nomes com * ou _ aparecem certinho no resultado', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards' }]);
  await perguntas('Mais *top*');
  await indicados('g', 'x_x', { ana: 'B' });
  await cmd('abrir');
  await votarTudo('ana', ['x_x']);
  await cmd('revelar');
  await clique('rev:tudo:1', 'admin', undefined, ADMIN);
  await esperarEnvios();
  const resumo = enviados.map((m) => m.corpo.content ?? '').join('\n');
  assert.match(resumo, /'Mais \\\*top\\\*'.*x\\_x/);
});

test('o Worker confere a assinatura do Discord', async () => {
  const par = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = Buffer.from(await crypto.subtle.exportKey('raw', par.publicKey)).toString('hex');
  const corpo = JSON.stringify({ type: 1 });
  const horario = '1700000000';
  const assinatura = Buffer.from(await crypto.subtle.sign({ name: 'Ed25519' }, par.privateKey, new TextEncoder().encode(horario + corpo))).toString('hex');
  const pedido = (sig) =>
    new Request('https://bot/', { method: 'POST', body: corpo, headers: { 'x-signature-ed25519': sig, 'x-signature-timestamp': horario } });
  const envWorker = { ...env, DISCORD_PUBLIC_KEY: pub };

  const ok = await worker.fetch(pedido(assinatura), envWorker, ctx);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { type: 1 });

  const falsa = assinatura.replace(/^./, (c) => (c === '0' ? '1' : '0'));
  assert.equal((await worker.fetch(pedido(falsa), envWorker, ctx)).status, 401);
});
