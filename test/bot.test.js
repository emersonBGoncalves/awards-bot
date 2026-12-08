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
  // O abrir chama o @here (e só ele pode notificar).
  assert.match(r.data.content, /^@here 🏆 O \*\*Awards 2026\*\* começou! Já dá para votar/);
  assert.deepEqual(r.data.allowed_mentions, { parse: ['everyone'] });
  assert.equal(r.data.flags, undefined);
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

/** Texto do resultado: as descrições dos cartões da mensagem. */
const textoDe = (dados) => dados.embeds.map((e) => e.description).join('\n');

/** Clica num botão da pergunta do encerrar (a mensagem clicada vem junto, como o Discord manda). */
const escolherNoEncerrar = (custom_id, conteudo, user = 'admin', perms = ADMIN) =>
  tratar({ ...base(user, perms), type: 3, message: { content: conteudo }, data: { custom_id } }, env, ctx);

test('ping do Discord', async () => {
  assert.deepEqual(await tratar({ type: 1 }, env, ctx), { type: 1 });
});

test('primeiro Awards já vem com as 20 perguntas de sempre', async () => {
  const criado = await cmd('criar'); // sem nome: "Awards" + o ano atual
  assert.match(criado.data.content, new RegExp(`\\*\\*Awards ${anoAtual()}\\*\\* criado`));
  assert.match(criado.data.content, /Já cadastrei as \*\*20 perguntas\*\*/);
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

  await clique('v:1:1', 'estranho', ['semapelido']);
  const revisao = await clique('r:1', 'estranho');
  assert.match(revisao.data.embeds[0].description, /↳ <@estranho>[\s\S]*↳ <@semapelido>[\s\S]*↳ \*em branco\*/);
  await clique('ok:1', 'estranho');

  const r = await encerrar();
  assert.equal(r.data.flags, undefined, 'o resultado é público');
  assert.match(textoDe(r.data), /\*\*"Amigo" mais animado do ano:\*\* <@estranho> · \*\*1 voto\*\*\n/);
  assert.match(textoDe(r.data), /\*\*"Amigo" AFK do ano:\*\* \*\*ninguém\*\* 🦗/);
});

test('votação completa: secreta, só conta quem confirmou, e o resultado sai numa citação só', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['emerson', 'tioa', 'daniel']);
  await votarTudo('caio', ['vitor', 'vitor', 'emerson']);
  await votarTudo('duda', ['emerson', 'tioa', 'emerson']);
  await votarTudo('edu', ['daniel', 'daniel', 'daniel'], false); // não confirmou: não conta

  const status = await cmd('status');
  assert.match(status.data.content, /\*\*4\*\* pessoas confirmaram/);
  assert.match(status.data.content, /\*\*1\*\* começou e ainda não confirmou/);
  // Lista quem confirmou (sem quem só começou), sem notificar ninguém.
  for (const quem of ['ana', 'bia', 'caio', 'duda']) assert.match(status.data.content, new RegExp(`^- <@${quem}>$`, 'm'));
  assert.doesNotMatch(status.data.content, /<@edu>/);
  assert.deepEqual(status.data.allowed_mentions, { parse: [] });

  // O banco não guarda o ID de quem votou.
  const eleitores = (await env.DB.prepare('SELECT DISTINCT voter FROM votes').all()).results.map((r) => r.voter);
  assert.equal(eleitores.length, 5);
  for (const v of eleitores) assert.match(v, /^[0-9a-f]{64}$/);

  // Mudar de ideia depois de confirmar: volta para a revisão e vale na hora.
  await clique('votar:1', 'caio');
  const mudou = await clique('v:1:0', 'caio', ['emerson']);
  assert.match(mudou.data.embeds[0].description, /já estão confirmados/);
  await clique('v:1:0', 'caio', ['vitor']);

  // Com empate, o encerrar pergunta: desempatar ou postar assim mesmo. Ainda não sai o resultado.
  const fechou = await encerrar();
  assert.match(fechou.data.content, /^🔒 A votação do \*\*Awards 2026\*\* foi encerrada com \*\*4\*\* votos confirmados/);
  assert.match(fechou.data.content, /Deu empate em \*\*2 perguntas\*\*/);
  assert.doesNotMatch(fechou.data.content, /<@/, 'a pergunta não entrega quem empatou');
  assert.deepEqual(fechou.data.components[0].components.map((b) => b.custom_id), ['fim:des:1', 'fim:rev:1']);
  assert.equal(enviados.length, 0);
  const curioso = await escolherNoEncerrar('fim:rev:1', fechou.data.content, 'ana', '0');
  assert.match(curioso.data.content, /Só quem organiza/);

  // "Postar o resultado assim mesmo": a própria mensagem vira o resultado.
  const r = await escolherNoEncerrar('fim:rev:1', fechou.data.content);
  assert.equal(r.type, 7);
  assert.deepEqual(r.data.components, []);
  assert.match(r.data.content, /^🔒 A votação[\s\S]*\n\n📜 Ficou empatado mesmo!$/);
  // Um cartão com a barra dourada: perguntas no tamanho normal e o prêmio final grande.
  assert.equal(r.data.embeds.length, 1);
  assert.equal(r.data.embeds[0].color, 0xf1c40f);
  assert.equal(r.data.embeds[0].title, '🏆 Awards 2026');
  assert.deepEqual(r.data.embeds[0].footer, { text: '4 pessoas votaram' });
  assert.equal(
    r.data.embeds[0].description,
    [
      '**"Amigo" mais animado do ano:** <@emerson> · **3 votos**',
      '**"Amigo" mais otaku do ano:** <@tioa> / <@vitor> · **empate, 2 votos cada**',
      '**"Amigo" AFK do ano:** <@daniel> / <@emerson> · **empate, 2 votos cada**',
      '',
      '## 👑 **Melhor "amigo" do ano:** <@emerson>',
    ].join('\n'),
  );

  // Clique duplo não posta de novo, e depois de postado não dá mais para desempatar.
  const deNovo = await escolherNoEncerrar('fim:rev:1', fechou.data.content);
  assert.deepEqual(deNovo.data, { allowed_mentions: { parse: [] }, components: [] });
  const tarde = await cmd('desempate');
  assert.match(tarde.data.content, /resultado já foi postado/);
  const outro = await cmd('encerrar');
  assert.match(outro.data.content, /resultado já foi postado/);
});

test('desempate: revota só entre os empatados; o prêmio final nunca desempata', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['vitor', 'tioa', 'emerson']);
  const fechou = await encerrar();

  // "Desempatar": a pergunta perde os botões e o aviso do desempate sai numa mensagem nova, com @here e o botão Votar
  // (editar mensagem não notifica ninguém).
  enviados = [];
  const r1 = await escolherNoEncerrar('fim:des:1', fechou.data.content);
  assert.equal(r1.type, 7);
  assert.match(r1.data.content, /foi encerrada com \*\*2\*\* votos confirmados\.\n\n⚖️ Vamos desempatar! O aviso está logo abaixo\.$/);
  assert.deepEqual(r1.data.components, []);
  await esperarEnvios();
  assert.equal(enviados.length, 1);
  const avisoDesempate = enviados[0].corpo;
  assert.match(enviados[0].url, /\/webhooks\/app\/tok/);
  assert.match(avisoDesempate.content, /^@here ⚖️ Deu empate no \*\*Awards 2026\*\*! Bora desempatar/);
  assert.deepEqual(avisoDesempate.allowed_mentions, { parse: ['everyone'] });
  assert.deepEqual(avisoDesempate.components[0].components.map((b) => b.custom_id), ['votar:1']);
  assert.match(avisoDesempate.embeds[0].description, /Deu empate em 3 perguntas/);
  assert.match(avisoDesempate.embeds[0].description, /<@emerson> x <@vitor>/);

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
  assert.match(fim1.data.content, /^🔒 O desempate foi encerrado com \*\*2\*\* votos confirmados/);
  assert.match(fim1.data.content, /Deu empate em \*\*1 pergunta\*\*/);

  const pelo = await cmd('desempate'); // o comando também abre o desempate, com o @here
  assert.match(pelo.data.content, /^@here ⚖️/);
  assert.deepEqual(pelo.data.allowed_mentions, { parse: ['everyone'] });
  await votarTudo('duda', ['emerson']);
  // Agora Vitor, Tio A e Emerson têm 1 prêmio cada: o prêmio final empata, mas não pede desempate.
  const fim2 = await encerrar();
  assert.equal(fim2.data.components, undefined);
  assert.equal(fim2.data.embeds[0].footer.text, '2 pessoas votaram');
  assert.equal(
    textoDe(fim2.data),
    [
      '**"Amigo" mais animado do ano:** <@vitor> · **1 voto** · ⚖️ **2 x 0 no desempate**',
      '**"Amigo" mais otaku do ano:** <@tioa> · **1 voto** · ⚖️ **2 x 0 no desempate**',
      '**"Amigo" AFK do ano:** <@emerson> · **1 voto** · ⚖️ **1 x 0 no desempate**',
      '',
      '## 👑 **Melhor "amigo" do ano:** <@emerson> / <@tioa> / <@vitor> · **empate**',
    ].join('\n'),
  );
});

test('encerrar com canal de destino: o resultado sai lá', async () => {
  env.DISCORD_TOKEN = 'token-falso';
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);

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
  const fechou = await encerrar([{ name: 'canal', value: 'c-resultados' }]);
  assert.equal(fechou.data.flags, 64);
  assert.match(fechou.data.content, /resultado foi para <#c-resultados>/);
  assert.equal(noCanal.length, 1);
  assert.equal(noCanal[0].embeds[0].title, '🏆 Awards 2026');
  assert.equal(noCanal[0].embeds[0].footer.text, '1 pessoa votou');
});

test('empate com canal de destino: a pergunta fica aqui e o resultado vai para lá', async () => {
  env.DISCORD_TOKEN = 'token-falso';
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['vitor', 'vitor', 'daniel']);
  const noCanal = [];
  globalThis.fetch = async (url, init = {}) => {
    noCanal.push({ url: String(url), corpo: JSON.parse(init.body) });
    return new Response('{}', { status: 200 });
  };
  const fechou = await encerrar([{ name: 'canal', value: 'c-resultados' }]);
  assert.equal(fechou.data.flags, undefined, 'a pergunta é pública, no canal do comando');
  assert.equal(noCanal.length, 0);
  const r = await escolherNoEncerrar('fim:rev:1', fechou.data.content);
  assert.match(r.data.content, /📜 Ficou empatado mesmo! O resultado está em <#c-resultados>\.$/);
  assert.deepEqual(r.data.components, []);
  assert.equal(noCanal.length, 1);
  assert.match(noCanal[0].url, /\/channels\/c-resultados\/messages/);
  assert.match(textoDe(noCanal[0].corpo), /<@emerson> \/ <@vitor> · \*\*empate, 1 voto cada\*\*/);
});

test('resultado grande continua em outro cartão, sem partir linha', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards 2026' }]);
  const longo = ' bem comprido'.repeat(12);
  const titulos = Array.from({ length: 25 }, (_, k) => `"Amigo" com um título${longo} número ${k + 1} do ano`);
  await perguntas(titulos.join('\n'));
  await cmd('abrir');
  await votarTudo('ana', titulos.map((_, k) => (k % 2 ? 'emerson' : 'vitor')));
  const r = await encerrar();
  const cartoes = [r.data, ...enviados.map((m) => m.corpo)].map((m) => m.embeds[0]);
  assert.ok(cartoes.length > 1);
  for (const c of cartoes) assert.ok(c.description.length <= 4096);
  assert.equal(cartoes[0].title, '🏆 Awards 2026', 'o título só no primeiro');
  assert.equal(cartoes.at(-1).title, undefined);
  assert.equal(cartoes[0].footer, undefined, 'o rodapé só no último');
  assert.equal(cartoes.at(-1).footer.text, '1 pessoa votou');
  assert.equal(cartoes.map((c) => c.description).join('\n').match(/do ano:\*\*/g).length, 26, '25 perguntas e o prêmio final, inteiras');
  assert.match(cartoes.at(-1).description, /## 👑 \*\*Melhor "amigo" do ano:\*\* <@vitor>$/); // Vitor leva 13 de 25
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
  for (const t of ['votes', 'ballots', 'participants', 'people'])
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

test('títulos com * ou _ aparecem certinho no resultado', async () => {
  await cmd('criar', [{ name: 'nome', value: 'Awards' }]);
  await perguntas('Mais *top*');
  await cmd('abrir');
  await votarTudo('ana', ['xx']);
  const r = await encerrar();
  assert.match(textoDe(r.data), /\*\*Mais \\\*top\\\*:\*\* <@xx> · \*\*1 voto\*\*/);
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

test('status acha os nomes de quem confirmou antes de existir a lista, pelos membros do servidor', async () => {
  await prepararAwards();
  await votarTudo('ana', ['emerson', 'vitor', 'daniel']);
  await votarTudo('bia', ['emerson', 'tioa', 'daniel']);
  await votarTudo('caio', ['vitor', 'vitor', 'emerson']);
  // Como era antes: só o HMAC guardado, sem o ID de quem confirmou. A Bia ficou registrada.
  await env.DB.prepare("DELETE FROM participants WHERE user_id <> 'bia'").run();

  // Sem o Server Members Intent, o Discord recusa e o status explica o que fazer.
  env.DISCORD_TOKEN = 'token-do-bot';
  globalThis.fetch = async () => new Response('{"message":"Missing Access"}', { status: 403 });
  const sem = await cmd('status');
  assert.match(sem.data.content, /^- <@bia>$/m);
  assert.match(sem.data.content, /Faltam os nomes de \*\*2\*\*[\s\S]*Server Members Intent/);

  const pedidos = [];
  globalThis.fetch = async (url, init = {}) => {
    pedidos.push({ url: String(url), auth: init.headers?.authorization });
    const membros = ['ana', 'bia', 'caio', 'duda', 'robo'].map((id) => ({ user: { id, bot: id === 'robo' } }));
    return new Response(JSON.stringify(membros), { status: 200 });
  };
  const st = await cmd('status');
  assert.match(pedidos[0].url, /\/guilds\/g1\/members\?limit=1000/);
  assert.equal(pedidos[0].auth, 'Bot token-do-bot');
  for (const quem of ['ana', 'bia', 'caio']) assert.match(st.data.content, new RegExp(`^- <@${quem}>$`, 'm'));
  assert.doesNotMatch(st.data.content, /duda|robo|Faltam|e mais/);

  // Ficou guardado: o próximo status nem precisa perguntar ao Discord.
  pedidos.length = 0;
  await cmd('status');
  assert.equal(pedidos.length, 0);
  const guardados = (await env.DB.prepare('SELECT user_id FROM participants ORDER BY user_id').all()).results.map((r) => r.user_id);
  assert.deepEqual(guardados, ['ana', 'bia', 'caio']);
});
