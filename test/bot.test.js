import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { criarD1 } from './d1-falso.js';
import { tratar, anoAtual } from '../src/bot.js';
import worker from '../src/index.js';

// Todas as migrações, em ordem, como no banco de verdade.
const PASTA = new URL('../migrations/', import.meta.url);
const SQL = readdirSync(PASTA)
  .filter((n) => n.endsWith('.sql'))
  .sort()
  .map((n) => readFileSync(new URL(n, PASTA), 'utf8'))
  .join('\n');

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

// Pessoas do servidor de teste: ID → apelido no servidor.
const APELIDO = { emerson: 'Emerson', vitor: 'Vitor', tioa: 'Tio A', daniel: 'Daniel', xx: 'x_x' };
/** O que o Discord manda junto quando alguém é escolhido no menu de pessoas. */
const resolvido = (ids) => ({
  users: Object.fromEntries(ids.map((id) => [id, { id, username: `user_${id}`, global_name: id === 'semapelido' ? 'Global' : null, bot: id === 'robo' }])),
  members: Object.fromEntries(ids.filter((id) => APELIDO[id]).map((id) => [id, { nick: APELIDO[id] }])),
});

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
  tratar({ ...base(user, perms), type: 3, data: { custom_id, values, ...(values ? { resolved: resolvido(values) } : {}) } }, env, ctx);
const enviarModal = (custom_id, components) =>
  tratar({ ...base('admin', ADMIN), type: 5, data: { custom_id, components } }, env, ctx);
/** Encerra e espera as mensagens que saem junto (o cartão com os botões da revelação). */
const encerrar = async (options) => {
  enviados = [];
  const r = await cmd('encerrar', options);
  await esperarEnvios();
  return r;
};
const perguntas = (texto) => enviarModal('m:cat:1', [{ type: 18, component: { type: 4, custom_id: 'texto', value: texto } }]);

async function prepararAwards() {
  await cmd('criar', [{ name: 'nome', value: 'Awards 2026' }]);
  await perguntas('"Amigo" mais animado do ano\n"Amigo" mais otaku do ano\n"Amigo" AFK do ano');
  const r = await cmd('abrir');
  assert.equal(r.type, 4);
  assert.equal(r.data.components[0].components[0].custom_id, 'votar:1');
}

/** Vota pela interface (escolhendo pelo ID da pessoa) e confirma. */
async function votarTudo(user, escolhas, confirmar = true) {
  let tela = await clique('votar:1', user);
  assert.equal(tela.data.flags, 64, 'a tela de voto tem de ser efêmera');
  for (const alvo of escolhas) {
    const menu = tela.data.components[0].components[0];
    if (menu.type === 3) assert.ok(menu.options.some((o) => o.value === alvo), `"${alvo}" não está entre os empatados: ${menu.options.map((o) => o.value)}`);
    else assert.equal(menu.type, 5, 'na votação normal o menu é o de pessoas do servidor');
    tela = await clique(menu.custom_id, user, [alvo]);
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

test('primeiro Awards já vem com as 20 perguntas de sempre', async () => {
  const criado = await cmd('criar'); // sem nome: "Awards" + o ano atual
  assert.match(criado.data.content, new RegExp(`\\*\\*Awards ${anoAtual()}\\*\\* criado`));
  assert.match(criado.data.content, /Já cadastrei as \*\*20 perguntas\*\*/);
  assert.doesNotMatch(criado.data.content, /indicados/);
  assert.equal(anoAtual(new Date('2027-01-01T01:00:00Z')), 2026, 'virada do ano no horário de Brasília');
  const ver = await cmd('ver');
  assert.match(ver.data.embeds[0].description, /Perguntas \(20\)\*\*\n1\. "Amigo" revelação do ano/);
  assert.match(ver.data.embeds[0].description, /1 pessoa do servidor pelo @/);
  const cat = await cmd('categorias');
  assert.equal(cat.type, 9);
  assert.match(cat.data.components[0].component.value, /"Amigo" mais xorume do ano/);
});

test('qualquer um do servidor vota, em qualquer pessoa pelo @ (até em si mesmo), mas não em bot', async () => {
  await prepararAwards();
  const aberto = (await cmd('ver')).data.embeds[0];
  assert.equal(aberto.fields[0].value, '🗳️ Votação aberta');

  let tela = await clique('votar:1', 'estranho');
  const menu = tela.data.components[0].components[0];
  assert.equal(menu.type, 5);
  assert.equal(menu.default_values, undefined);

  const robo = await clique('v:1:0', 'estranho', ['robo']);
  assert.equal(robo.data.flags, 64);
  assert.match(robo.data.content, /Bot não concorre/);

  tela = await clique('v:1:0', 'estranho', ['estranho']); // votar em si mesmo pode
  assert.match(tela.data.embeds[0].title, /otaku/, 'depois do voto vai para a próxima pergunta');
  tela = await clique('n:1:0', 'estranho');
  assert.deepEqual(tela.data.components[0].components[0].default_values, [{ id: 'estranho', type: 'user' }], 'o voto atual vem marcado');
  assert.match(tela.data.embeds[0].description, /Seu voto: <@estranho>/);

  await clique('v:1:1', 'estranho', ['semapelido']); // sem apelido no servidor: usa o nome global
  const revisao = await clique('r:1', 'estranho');
  assert.match(revisao.data.embeds[0].description, /↳ <@estranho>[\s\S]*↳ <@semapelido>[\s\S]*↳ \*em branco\*/);
  await clique('ok:1', 'estranho');

  await encerrar();
  const { cartoes } = await revelarTudoUmPorUm();
  assert.match(cartoes[0].embeds[0].description, /# 🏆 user\\_estranho\n<@estranho> · \*\*1 voto\*\*/);
  assert.match(cartoes[1].embeds[0].description, /# 🏆 Global\n<@semapelido>/);
  assert.match(cartoes[2].embeds[0].description, /Ninguém recebeu voto/);
});

test('votação completa: secreta, só conta quem confirmou, e revela no formato certo', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['emerson', 'tioa', 'daniel']);
  await votarTudo('caio', ['vitor', 'vitor', 'emerson']);
  await votarTudo('duda', ['emerson', 'tioa', 'emerson']);
  await votarTudo('edu', ['daniel', 'daniel', 'daniel'], false); // não confirmou: não conta

  const status = await cmd('status');
  assert.match(status.data.content, /\*\*4\*\* pessoas confirmaram/);
  assert.match(status.data.content, /\*\*1\*\* começou e ainda não confirmou/);

  // O banco não guarda o ID de quem votou.
  const eleitores = (await env.DB.prepare('SELECT DISTINCT voter FROM votes').all()).results.map((r) => r.voter);
  assert.equal(eleitores.length, 5);
  for (const v of eleitores) assert.match(v, /^[0-9a-f]{64}$/);

  // Mudar de ideia depois de confirmar: volta para a revisão e vale na hora.
  await clique('votar:1', 'caio');
  const mudou = await clique('v:1:0', 'caio', ['emerson']);
  assert.match(mudou.data.embeds[0].description, /já estão confirmados/);
  await clique('v:1:0', 'caio', ['vitor']);

  // Com empate, o encerrar pergunta: desempatar ou revelar assim mesmo. Ainda não sai a revelação.
  const fechou = await encerrar();
  assert.match(fechou.data.content, /Deu empate em \*\*2 perguntas\*\*/);
  assert.doesNotMatch(fechou.data.content, /Vitor|Tio A/, 'a pergunta não entrega quem empatou');
  assert.deepEqual(fechou.data.components[0].components.map((b) => b.custom_id), ['fim:des:1', 'fim:rev:1']);
  assert.equal(enviados.length, 0);
  const curioso = await clique('fim:rev:1', 'ana');
  assert.match(curioso.data.content, /Só quem organiza/);

  // "Revelar assim mesmo": a própria mensagem vira o cartão com os botões da revelação.
  const intro = await tratar(
    { ...base('admin', ADMIN), type: 3, message: { content: fechou.data.content }, data: { custom_id: 'fim:rev:1' } },
    env,
    ctx,
  );
  assert.equal(intro.type, 7);
  assert.match(intro.data.content, /^🔒 A votação[\s\S]*Vai ficar empatado mesmo/);
  assert.doesNotMatch(intro.data.content, /Desempatar antes/);
  assert.match(intro.data.embeds[0].description, /4 pessoas votaram/);
  assert.equal(intro.data.components[0].components[0].custom_id, 'rev:prox:1');
  // Quem não organiza não revela.
  const negado = await clique('rev:prox:1', 'ana');
  assert.equal(negado.data.flags, 64);

  const { cartoes, resumo } = await revelarTudoUmPorUm();
  assert.equal(cartoes.length, 5, '3 perguntas, o "E..." e o prêmio final');
  assert.equal(cartoes[0].embeds[0].title, '"Amigo" mais animado do ano');
  assert.match(cartoes[0].embeds[0].description, /# 🏆 Emerson\n<@emerson> · \*\*3 votos\*\*/);
  assert.match(cartoes[0].embeds[0].description, /▸ Vitor · 1/);
  assert.match(cartoes[1].embeds[0].description, /Tio A & Vitor\n\*\*Empate!\*\* 2 votos para cada\n<@tioa> <@vitor>/);
  assert.match(cartoes[3].embeds[0].description, /^# E\.\.\./);
  assert.match(cartoes[4].embeds[0].description, /# 👑 Emerson\n<@emerson> · \*\*2 prêmios\*\*/);
  assert.deepEqual(cartoes[4].components, [], 'o último cartão não tem botões');

  assert.equal(
    resumo,
    [
      '📜 **Awards 2026: resultado completo**',
      '',
      `O prêmio de ***'"Amigo" mais animado do ano'*** foi para: 🏆 ***<@emerson>*** com **3** votos`,
      `O prêmio de ***'"Amigo" mais otaku do ano'*** foi para: 🏆 ***<@tioa> / <@vitor>*** - Empate - **2 / 2** votos`,
      `O prêmio de ***'"Amigo" AFK do ano'*** foi para: 🏆 ***<@daniel> / <@emerson>*** - Empate - **2 / 2** votos`,
      'E...',
      `O prêmio de ***'Melhor "amigo" do ano'*** foi para: 🏆 ***<@emerson>*** com **2** prêmios`,
    ].join('\n'),
  );

  const deNovo = await clique('rev:prox:1', 'admin', undefined, ADMIN);
  assert.deepEqual(deNovo.data.components, [], 'depois do fim não revela de novo');
});

test('desempate: revota só entre os empatados, e depois o prêmio final', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['vitor', 'tioa', 'emerson']);
  await encerrar();

  // "Desempatar": a mensagem do encerrar vira o aviso do desempate, com o botão Votar.
  const r1 = await clique('fim:des:1', 'admin', undefined, ADMIN);
  assert.equal(r1.type, 7);
  assert.deepEqual(r1.data.components[0].components.map((b) => b.custom_id), ['votar:1']);
  assert.match(r1.data.embeds[0].description, /Deu empate em 3 perguntas/);
  assert.match(r1.data.embeds[0].description, /<@emerson> x <@vitor>/);

  // A tela do desempate só tem as perguntas empatadas e só os empatados, pelo nome.
  const tela = await clique('votar:1', 'caio');
  assert.match(tela.data.embeds[0].author.name, /Desempate/);
  const menu = tela.data.components[0].components[0];
  assert.equal(menu.type, 3);
  assert.deepEqual(menu.options.map((o) => o.label), ['Emerson', 'Vitor']);
  const intruso = await clique('v:1:0', 'caio', ['daniel']);
  assert.match(intruso.data.embeds[0].description, /Escolha \*\*1\*\*/, 'quem não empatou não conta');
  await votarTudo('caio', ['vitor', 'tioa', 'daniel']);
  await votarTudo('ana', ['vitor', 'tioa', 'emerson']);
  const st = await cmd('status');
  assert.match(st.data.content, /desempate 1/);
  const fim1 = await encerrar();
  // Animado: Vitor; otaku: Tio A; AFK: empatou de novo (Daniel 1 x Emerson 1).
  assert.match(fim1.data.content, /Deu empate em \*\*1 pergunta\*\*/);

  await cmd('desempate'); // o comando também abre o desempate
  await votarTudo('duda', ['emerson']);
  const fim2 = await encerrar();
  // Agora Vitor, Tio A e Emerson têm 1 prêmio cada: o prêmio final empata, mas ele não tem voto e não pede desempate.
  assert.match(fim2.data.content, /esperar a revelação/);
  assert.equal(fim2.data.components, undefined);
  const semEmpate = await cmd('desempate');
  assert.match(semEmpate.data.content, /Não há nenhum empate/);

  const { cartoes, resumo } = await revelarTudoUmPorUm();
  assert.match(cartoes[0].embeds[0].description, /# 🏆 Vitor\n<@vitor> · \*\*1 voto\*\*\n⚖️ Desempate: Vitor 2 x Emerson 0/);
  // AFK empatou na 1ª rodada de desempate e foi decidido na 2ª.
  assert.match(cartoes[2].embeds[0].description, /# 🏆 Emerson\n<@emerson> · \*\*1 voto\*\*\n⚖️ Desempate: Emerson 1 x Daniel 0/);
  assert.doesNotMatch(cartoes[4].embeds[0].description, /Desempate/);
  assert.match(resumo, /🏆 \*\*\*<@vitor>\*\*\* com \*\*1\*\* voto - Desempate - \*\*2 x 0\*\*/);
  assert.match(resumo, /'Melhor "amigo" do ano'\*\*\* foi para: 🏆 \*\*\*<@emerson> \/ <@tioa> \/ <@vitor>\*\*\* - Empate - \*\*1 \/ 1 \/ 1\*\* prêmio$/m);
});

test('revelar tudo de uma vez agrupa os cartões e manda o resumo', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await encerrar();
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

test('encerrar com canal de destino: aviso, revelação e resumo saem lá', async () => {
  env.DISCORD_TOKEN = 'token-falso';
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);

  // Sem permissão no canal: avisa e NÃO fecha a votação.
  globalThis.fetch = async () => new Response('{"message":"Missing Access"}', { status: 403 });
  const negado = await encerrar([{ name: 'canal', value: 'c-resultados' }]);
  assert.match(negado.data.content, /Não consigo escrever em <#c-resultados>/);
  assert.equal((await env.DB.prepare('SELECT status FROM awards').first()).status, 'aberto');

  const noCanal = [];
  globalThis.fetch = async (url, init = {}) => {
    const corpo = JSON.parse(init.body);
    if (String(url).includes('/channels/c-resultados/messages')) noCanal.push(corpo);
    else enviados.push({ url: String(url), corpo });
    return new Response('{}', { status: 200 });
  };
  const fechou = await encerrar([{ name: 'canal', value: 'c-resultados' }]);
  assert.equal(fechou.data.flags, 64);
  assert.match(fechou.data.content, /aviso e os botões da revelação foram para <#c-resultados>/);
  assert.match(noCanal[0].content, /encerrado com \*\*1\*\* voto confirmado/);

  await esperarEnvios();
  assert.equal(noCanal[1].components[0].components[0].custom_id, 'rev:prox:1', 'os botões da revelação também vão para lá');
});

test('apagar deixa escolher qual Awards e só apaga depois do botão', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await encerrar();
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
  for (const t of ['votes', 'ballots', 'people'])
    assert.equal((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE award_id = 1`).first()).n, 0, `sobrou coisa em ${t}`);
});

test('votar depois de encerrar é recusado', async () => {
  await prepararAwards();
  await encerrar();
  const r = await clique('votar:1', 'ana');
  assert.match(r.data.content, /encerrada/);
});

test('novo Awards copia as perguntas do anterior', async () => {
  await prepararAwards();
  await encerrar();
  const r = await cmd('criar', [{ name: 'nome', value: 'Awards 2027' }]);
  assert.match(r.data.content, /Copiei as perguntas do \*\*Awards 2026\*\*/);
  const ver = await cmd('ver');
  assert.match(ver.data.embeds[0].description, /Perguntas \(3\)\*\*\n1\. "Amigo" mais animado do ano/);
});

test('nomes com * ou _ aparecem certinho no resultado', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards' }]);
  await perguntas('Mais *top*');
  await cmd('abrir');
  await votarTudo('ana', ['xx']);
  await encerrar();
  enviados = [];
  await clique('rev:tudo:1', 'admin', undefined, ADMIN);
  await esperarEnvios();
  const cartao = enviados[0].corpo.embeds[0];
  assert.equal(cartao.title, 'Mais *top*');
  assert.match(cartao.description, /# 🏆 x\\_x/);
  const resumo = enviados.map((m) => m.corpo.content ?? '').join('\n');
  assert.match(resumo, /'Mais \\\*top\\\*'.*<@xx>/);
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
