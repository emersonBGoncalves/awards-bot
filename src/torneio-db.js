// Consultas do /tournament ao banco D1.

export const torneioAtual = (DB, guild) =>
  DB.prepare('SELECT * FROM tournaments WHERE guild_id = ? ORDER BY id DESC LIMIT 1').bind(guild).first();

export const torneioPorId = (DB, id) => DB.prepare('SELECT * FROM tournaments WHERE id = ?').bind(id).first();

export async function criarTorneio(DB, { guild, nome, autor }) {
  const r = await DB.prepare('INSERT INTO tournaments (guild_id, name, created_by, created_at) VALUES (?, ?, ?, ?)')
    .bind(guild, nome, autor, Date.now())
    .run();
  return r.meta.last_row_id;
}

export const participantes = async (DB, id) =>
  (await DB.prepare('SELECT id, name FROM tournament_entries WHERE tournament_id = ? ORDER BY id').bind(id).all()).results;

export const adicionarParticipantes = (DB, id, nomes) =>
  DB.batch(nomes.map((n) => DB.prepare('INSERT INTO tournament_entries (tournament_id, name) VALUES (?, ?)').bind(id, n)));

export const removerParticipante = async (DB, id, entrada) =>
  (await DB.prepare('DELETE FROM tournament_entries WHERE tournament_id = ? AND id = ?').bind(id, entrada).run()).meta.changes > 0;

export const partidas = async (DB, id) =>
  (await DB.prepare('SELECT * FROM tournament_matches WHERE tournament_id = ? ORDER BY round, slot').bind(id).all()).results;

export const partidaPorId = (DB, id) => DB.prepare('SELECT * FROM tournament_matches WHERE id = ?').bind(id).first();

/** Grava a chave sorteada e põe o torneio em andamento, tudo de uma vez. */
export function iniciar(DB, t, { canal, porLote, horas, tamanho, confrontos }) {
  const ins = () =>
    DB.prepare(
      'INSERT INTO tournament_matches (tournament_id, round, slot, a_entry, b_entry, winner, status, bye) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
  return DB.batch([
    DB.prepare(
      "UPDATE tournaments SET status = 'andamento', channel_id = ?, per_batch = ?, hours = ?, size = ? WHERE id = ? AND status = 'rascunho'",
    ).bind(canal, porLote, horas, tamanho, t.id),
    ...confrontos.map((c) => ins().bind(t.id, c.round, c.slot, c.a ?? null, c.b ?? null, c.winner ?? null, c.status, c.bye ? 1 : 0)),
  ]);
}

export const loteAberto = (DB, id) =>
  DB.prepare("SELECT * FROM tournament_batches WHERE tournament_id = ? AND status = 'aberto'").bind(id).first();

export const lotePorId = (DB, id) => DB.prepare('SELECT * FROM tournament_batches WHERE id = ?').bind(id).first();

export const lotesVencidos = async (DB, agora) =>
  (await DB.prepare("SELECT * FROM tournament_batches WHERE status = 'aberto' AND closes_at <= ? ORDER BY closes_at").bind(agora).all())
    .results;

export const contarLotes = async (DB, id) =>
  (await DB.prepare('SELECT COUNT(*) AS n FROM tournament_batches WHERE tournament_id = ?').bind(id).first()).n;

/**
 * Abre um lote com os confrontos dados. Devolve o id do lote, ou null se já havia um aberto
 * (o índice único só deixa um lote aberto por torneio, então duas chamadas juntas não abrem dois).
 */
export async function abrirLote(DB, t, { numero, rodada, agora, fecha, ids }) {
  let r;
  try {
    r = await DB.prepare(
      "INSERT INTO tournament_batches (tournament_id, number, round, status, opened_at, closes_at) VALUES (?, ?, ?, 'aberto', ?, ?)",
    )
      .bind(t.id, numero, rodada, agora, fecha)
      .run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e?.message))) return null;
    throw e;
  }
  const lote = r.meta.last_row_id;
  await DB.batch(ids.map((id) => DB.prepare("UPDATE tournament_matches SET status = 'votando', batch_id = ? WHERE id = ?").bind(lote, id)));
  return lote;
}

export const guardarMensagensDoLote = (DB, lote, mensagens) =>
  DB.prepare('UPDATE tournament_batches SET messages = ? WHERE id = ?').bind(JSON.stringify(mensagens), lote).run();

/** Marca o lote como fechado. Só a primeira chamada ganha true: o fechamento não roda duas vezes. */
export async function marcarLoteFechado(DB, lote, agora) {
  const r = await DB.prepare("UPDATE tournament_batches SET status = 'fechado', closes_at = MIN(closes_at, ?) WHERE id = ? AND status = 'aberto'")
    .bind(agora, lote)
    .run();
  return r.meta.changes > 0;
}

export const adiantarPrazo = (DB, lote, agora) =>
  DB.prepare("UPDATE tournament_batches SET closes_at = ? WHERE id = ? AND status = 'aberto'").bind(agora, lote).run();

export const partidasDoLote = async (DB, lote) =>
  (await DB.prepare('SELECT * FROM tournament_matches WHERE batch_id = ? ORDER BY slot').bind(lote).all()).results;

/** Votos de cada confronto do lote, só da tentativa atual de cada um: Map(id → { a, b }). */
export async function contagemDoLote(DB, lote) {
  const { results } = await DB.prepare(
    `SELECT v.match_id, v.choice, COUNT(*) AS n FROM tournament_votes v
       JOIN tournament_matches m ON m.id = v.match_id AND m.attempt = v.attempt
      WHERE m.batch_id = ? GROUP BY v.match_id, v.choice`,
  )
    .bind(lote)
    .all();
  const mapa = new Map();
  for (const r of results) {
    const c = mapa.get(r.match_id) ?? { a: 0, b: 0 };
    c[r.choice] = r.n;
    mapa.set(r.match_id, c);
  }
  return mapa;
}

export const votar = (DB, partida, tentativa, eleitor, escolha) =>
  DB.prepare(
    'INSERT INTO tournament_votes (match_id, attempt, voter, choice) VALUES (?, ?, ?, ?) ON CONFLICT (match_id, attempt, voter) DO UPDATE SET choice = excluded.choice',
  )
    .bind(partida, tentativa, eleitor, escolha)
    .run();

export const quantosVotaram = async (DB, lote) =>
  (
    await DB.prepare(
      `SELECT COUNT(DISTINCT v.voter) AS n FROM tournament_votes v
         JOIN tournament_matches m ON m.id = v.match_id AND m.attempt = v.attempt WHERE m.batch_id = ?`,
    )
      .bind(lote)
      .first()
  ).n;

/** Votos de uma pessoa (pelo HMAC) nos confrontos do lote, na tentativa atual: Map(id → 'a' | 'b'). */
export async function votosDoEleitorNoLote(DB, lote, eleitor) {
  const { results } = await DB.prepare(
    `SELECT v.match_id, v.choice FROM tournament_votes v
       JOIN tournament_matches m ON m.id = v.match_id AND m.attempt = v.attempt
      WHERE m.batch_id = ? AND v.voter = ?`,
  )
    .bind(lote, eleitor)
    .all();
  return new Map(results.map((r) => [r.match_id, r.choice]));
}

/** Quantas pessoas diferentes votaram em pelo menos um destes confrontos (tentativa atual de cada). */
export async function quantosVotaramEm(DB, ids) {
  if (!ids.length) return 0;
  return (
    await DB.prepare(
      `SELECT COUNT(DISTINCT v.voter) AS n FROM tournament_votes v
         JOIN tournament_matches m ON m.id = v.match_id AND m.attempt = v.attempt
        WHERE m.id IN (${ids.map(() => '?').join(', ')})`,
    )
      .bind(...ids)
      .first()
  ).n;
}

/** Comandos que levam o vencedor de um confronto para o confronto seguinte (e o deixam pronto, se já tiver os dois). */
export function levarAdiante(DB, t, partida, vencedor) {
  const prox = { round: partida.round + 1, slot: Math.floor(partida.slot / 2) };
  const lado = partida.slot % 2 === 0 ? 'a_entry' : 'b_entry';
  return [
    DB.prepare(`UPDATE tournament_matches SET ${lado} = ? WHERE tournament_id = ? AND round = ? AND slot = ?`).bind(
      vencedor,
      t.id,
      prox.round,
      prox.slot,
    ),
    DB.prepare(
      "UPDATE tournament_matches SET status = 'pronto' WHERE tournament_id = ? AND round = ? AND slot = ? AND status = 'aguardando' AND a_entry IS NOT NULL AND b_entry IS NOT NULL",
    ).bind(t.id, prox.round, prox.slot),
  ];
}

/** Grava o placar de um confronto: decidido (com vencedor) ou empate (espera quem organiza). */
export function placar(DB, partida, { a, b, vencedor }) {
  return DB.prepare('UPDATE tournament_matches SET votes_a = ?, votes_b = ?, winner = ?, status = ? WHERE id = ?').bind(
    a,
    b,
    vencedor ?? null,
    vencedor ? 'decidido' : 'empate',
    partida.id,
  );
}

/** Quem organiza escolheu quem passa num empate. Só vale se o confronto ainda estiver empatado. */
export async function decidirEmpate(DB, partida, vencedor, quem) {
  const r = await DB.prepare(
    "UPDATE tournament_matches SET winner = ?, status = 'decidido', decided_by = ? WHERE id = ? AND status = 'empate'",
  )
    .bind(vencedor, quem, partida.id)
    .run();
  return r.meta.changes > 0;
}

/** Empate vai para nova votação: nova tentativa, volta a ficar pronto para o próximo lote. */
export async function revotar(DB, partida) {
  const r = await DB.prepare(
    "UPDATE tournament_matches SET status = 'pronto', attempt = attempt + 1, batch_id = NULL, votes_a = NULL, votes_b = NULL WHERE id = ? AND status = 'empate'",
  )
    .bind(partida.id)
    .run();
  return r.meta.changes > 0;
}

/** Fecha o torneio. Só a primeira chamada ganha true (o campeão é anunciado uma vez só). */
export async function encerrar(DB, id) {
  const r = await DB.prepare("UPDATE tournaments SET status = 'encerrado' WHERE id = ? AND status = 'andamento'").bind(id).run();
  return r.meta.changes > 0;
}

export const apagar = (DB, id) =>
  DB.batch([
    DB.prepare('DELETE FROM tournament_votes WHERE match_id IN (SELECT id FROM tournament_matches WHERE tournament_id = ?)').bind(id),
    DB.prepare('DELETE FROM tournament_matches WHERE tournament_id = ?').bind(id),
    DB.prepare('DELETE FROM tournament_batches WHERE tournament_id = ?').bind(id),
    DB.prepare('DELETE FROM tournament_entries WHERE tournament_id = ?').bind(id),
    DB.prepare('DELETE FROM tournaments WHERE id = ?').bind(id),
  ]);
