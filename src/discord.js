// Pequenos ajudantes para a API de interações do Discord (sem biblioteca).

export const T = { PING: 1, COMANDO: 2, COMPONENTE: 3, AUTOCOMPLETE: 4, MODAL: 5 };
export const R = { PONG: 1, MENSAGEM: 4, ATUALIZAR_DEPOIS: 6, ATUALIZAR: 7, SUGESTOES: 8, MODAL: 9 };
const EFEMERA = 64;
const SEM_MENCOES = { parse: [] };
const API = 'https://discord.com/api/v10';

export function mensagem(data, { efemera = false } = {}) {
  return {
    type: R.MENSAGEM,
    data: { allowed_mentions: SEM_MENCOES, ...data, ...(efemera ? { flags: EFEMERA } : {}) },
  };
}

export function atualizar(data) {
  return { type: R.ATUALIZAR, data: { allowed_mentions: SEM_MENCOES, ...data } };
}

/** Componente "Label" (tipo 18): título + descrição em volta de um campo dentro de um modal. */
export const rotulo = (titulo, descricao, componente) => ({
  type: 18,
  label: titulo.slice(0, 45),
  ...(descricao ? { description: descricao.slice(0, 100) } : {}),
  component: componente,
});

export function campoTexto(customId, { valor, placeholder, obrigatorio = true, max = 4000 } = {}) {
  const campo = { type: 4, custom_id: customId, style: 2, required: obrigatorio, max_length: max };
  if (valor) campo.value = valor.slice(0, max);
  if (placeholder) campo.placeholder = placeholder.slice(0, 100);
  return campo;
}

export const modal = (customId, titulo, componentes) => ({
  type: R.MODAL,
  data: { custom_id: customId, title: titulo.length > 45 ? titulo.slice(0, 44) + '…' : titulo, components: componentes },
});

/** Acha um campo de um modal enviado, em qualquer nível de aninhamento. */
export function campoDoModal(componentes, customId) {
  for (const c of componentes ?? []) {
    if (c.custom_id === customId) return c;
    const dentro = campoDoModal(c.components ?? (c.component ? [c.component] : []), customId);
    if (dentro) return dentro;
  }
  return undefined;
}

export const linha = (...componentes) => ({ type: 1, components: componentes });

/** Menu de opções (string select). opcoes = [{ label, value, description? }], até 25. */
export const menu = (customId, placeholder, opcoes) => ({ type: 3, custom_id: customId, placeholder: placeholder.slice(0, 150), options: opcoes });

export function botao(rotulo, customId, estilo = 1, desativado = false) {
  return { type: 2, style: estilo, label: rotulo, custom_id: customId, disabled: desativado };
}

/** Confere a assinatura Ed25519 que o Discord manda em toda interação. Devolve o corpo ou null. */
export async function verificarAssinatura(request, chavePublicaHex) {
  const assinatura = request.headers.get('x-signature-ed25519');
  const horario = request.headers.get('x-signature-timestamp');
  const corpo = await request.text();
  if (!assinatura || !horario || !chavePublicaHex) return null;
  try {
    const chave = await crypto.subtle.importKey('raw', deHex(chavePublicaHex), { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, chave, deHex(assinatura), new TextEncoder().encode(horario + corpo));
    return ok ? corpo : null;
  } catch {
    return null;
  }
}

function deHex(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error('hex inválido');
  return Uint8Array.from(hex.match(/../g), (b) => parseInt(b, 16));
}

const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Manda uma mensagem de acompanhamento (follow-up) pela interação. Não precisa do token do bot.
 * Tenta de novo se o Discord ainda não registrou a resposta inicial (404) ou pediu calma (429).
 */
export async function followup(appId, token, data) {
  for (let tentativa = 0; tentativa < 10; tentativa++) {
    const r = await fetch(`${API}/webhooks/${appId}/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: SEM_MENCOES, ...data }),
    });
    if (r.ok) return true;
    if (r.status === 429) {
      const info = await r.json().catch(() => ({}));
      await espera(Math.ceil((info.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    if (r.status === 404) {
      await espera(400);
      continue;
    }
    console.error('follow-up falhou', r.status, await r.text().catch(() => ''));
    return false;
  }
  console.error('follow-up desistiu depois de 10 tentativas');
  return false;
}

/**
 * Posta uma mensagem num canal qualquer do servidor, em nome do bot (precisa do token do bot).
 * Devolve { ok, status, id } para dar um aviso claro quando faltar permissão (id = da mensagem postada).
 */
export async function enviarNoCanal(tokenBot, canalId, data) {
  if (!tokenBot) return { ok: false, status: 0 };
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const r = await fetch(`${API}/channels/${canalId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bot ${tokenBot}`, 'content-type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: SEM_MENCOES, ...data }),
    });
    if (r.ok) return { ok: true, status: r.status, id: (await r.json().catch(() => ({}))).id };
    if (r.status === 429) {
      const info = await r.json().catch(() => ({}));
      await espera(Math.ceil((info.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    console.error('envio ao canal falhou', r.status, await r.text().catch(() => ''));
    return { ok: false, status: r.status };
  }
  return { ok: false, status: 429 };
}

/**
 * Posta uma mensagem com um arquivo anexado (ex.: a imagem da chave do torneio), em nome do bot.
 * arquivo = { nome, dados (Blob ou bytes), tipo }.
 */
export async function enviarArquivoNoCanal(tokenBot, canalId, data, arquivo) {
  if (!tokenBot) return { ok: false, status: 0 };
  const blob = arquivo.dados instanceof Blob ? arquivo.dados : new Blob([arquivo.dados], { type: arquivo.tipo });
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const corpo = new FormData();
    corpo.append(
      'payload_json',
      JSON.stringify({ allowed_mentions: SEM_MENCOES, ...data, attachments: [{ id: 0, filename: arquivo.nome }] }),
    );
    corpo.append('files[0]', blob, arquivo.nome);
    const r = await fetch(`${API}/channels/${canalId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bot ${tokenBot}` },
      body: corpo,
    });
    if (r.ok) return { ok: true, status: r.status, id: (await r.json().catch(() => ({}))).id };
    if (r.status === 429) {
      const info = await r.json().catch(() => ({}));
      await espera(Math.ceil((info.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    console.error('envio de arquivo ao canal falhou', r.status, await r.text().catch(() => ''));
    return { ok: false, status: r.status };
  }
  return { ok: false, status: 429 };
}

/** Edita uma mensagem que o bot postou num canal (ex.: tirar os botões de votação quando o lote fecha). */
export async function editarNoCanal(tokenBot, canalId, mensagemId, data) {
  if (!tokenBot) return { ok: false, status: 0 };
  for (let tentativa = 0; tentativa < 5; tentativa++) {
    const r = await fetch(`${API}/channels/${canalId}/messages/${mensagemId}`, {
      method: 'PATCH',
      headers: { authorization: `Bot ${tokenBot}`, 'content-type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: SEM_MENCOES, ...data }),
    });
    if (r.ok) return { ok: true, status: r.status };
    if (r.status === 429) {
      const info = await r.json().catch(() => ({}));
      await espera(Math.ceil((info.retry_after ?? 1) * 1000) + 100);
      continue;
    }
    console.error('edição no canal falhou', r.status, await r.text().catch(() => ''));
    return { ok: false, status: r.status };
  }
  return { ok: false, status: 429 };
}

/**
 * IDs de todas as pessoas (sem bots) do servidor. Precisa do token do bot e do
 * "Server Members Intent" ligado no Developer Portal; sem ele o Discord responde 403.
 */
export async function membrosDoServidor(tokenBot, guildId) {
  if (!tokenBot) return { ok: false, status: 0 };
  const ids = [];
  let depois = '0';
  for (;;) {
    const r = await fetch(`${API}/guilds/${guildId}/members?limit=1000&after=${depois}`, {
      headers: { authorization: `Bot ${tokenBot}` },
    });
    if (!r.ok) {
      console.error('lista de membros falhou', r.status, await r.text().catch(() => ''));
      return { ok: false, status: r.status };
    }
    const pagina = await r.json();
    for (const m of pagina) if (!m.user?.bot) ids.push(m.user.id);
    if (pagina.length < 1000) return { ok: true, ids };
    depois = pagina[pagina.length - 1].user.id;
  }
}

export async function enviarEmOrdem(appId, token, mensagens) {
  for (const m of mensagens) await followup(appId, token, m);
}
