// Ajudantes usados pelo /awards e pelo /tournament.
import { mensagem } from './discord.js';

export const erro = (texto) => mensagem({ content: `⚠️ ${texto}` }, { efemera: true });
export const aviso = (texto) => mensagem({ content: texto }, { efemera: true });
export const usuario = (i) => i.member?.user ?? i.user;

/** Quem organiza: tem Gerenciar Servidor ou Administrador, ou criou o Awards/torneio. */
export function organizador(i, dono) {
  const p = BigInt(i.member?.permissions ?? 0);
  return (p & 0x20n) !== 0n || (p & 0x8n) !== 0n || usuario(i)?.id === dono?.created_by;
}

/** Identificador do eleitor guardado no banco: HMAC do ID do Discord, diferente a cada votação. */
export async function chaveEleitor(segredo, votacaoId, userId) {
  if (!segredo) throw new Error('O segredo VOTER_SECRET não foi configurado no servidor do bot.');
  const enc = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = await crypto.subtle.sign('HMAC', chave, enc.encode(`${votacaoId}:${userId}`));
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
