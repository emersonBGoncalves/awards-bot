// Consultas ao banco D1 (SQLite da Cloudflare).

export const awardAtual = (DB, guild) =>
  DB.prepare('SELECT * FROM awards WHERE guild_id = ? ORDER BY id DESC LIMIT 1').bind(guild).first();

export const awardsDoServidor = async (DB, guild) =>
  (await DB.prepare('SELECT id, name, status FROM awards WHERE guild_id = ? ORDER BY id DESC').bind(guild).all()).results;

export const awardPorId = (DB, id) => DB.prepare('SELECT * FROM awards WHERE id = ?').bind(id).first();

export async function criarAward(DB, { guild, nome, final, autor }) {
  const r = await DB.prepare(
    'INSERT INTO awards (guild_id, name, final_title, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(guild, nome, final, autor, Date.now())
    .run();
  return r.meta.last_row_id;
}

export const categorias = async (DB, id) =>
  (await DB.prepare('SELECT id, title FROM categories WHERE award_id = ? ORDER BY position').bind(id).all()).results;

/** Troca as perguntas mantendo as que continuam iguais. */
export async function substituirCategorias(DB, id, titulos) {
  const atuais = await categorias(DB, id);
  const porTitulo = new Map(atuais.map((c) => [c.title, c.id]));
  const mantidas = new Set();
  const comandos = titulos.map((t, k) => {
    const existente = porTitulo.get(t);
    if (existente) {
      mantidas.add(existente);
      return DB.prepare('UPDATE categories SET position = ? WHERE id = ?').bind(k, existente);
    }
    return DB.prepare('INSERT INTO categories (award_id, position, title) VALUES (?, ?, ?)').bind(id, k, t);
  });
  for (const c of atuais.filter((c) => !mantidas.has(c.id))) comandos.push(DB.prepare('DELETE FROM categories WHERE id = ?').bind(c.id));
  await DB.batch(comandos);
}

/** Copia as perguntas de um Awards para outro (o do ano seguinte). */
export async function copiarPerguntas(DB, de, para) {
  const cats = await categorias(DB, de);
  if (cats.length)
    await DB.batch(cats.map((c, k) => DB.prepare('INSERT INTO categories (award_id, position, title) VALUES (?, ?, ?)').bind(para, k, c.title)));
}

/** Votos de um eleitor numa rodada: Map(pergunta → ID de quem recebeu o voto). */
export async function votosDoEleitor(DB, id, rodada, eleitor) {
  const { results } = await DB.prepare('SELECT category_id, target FROM votes WHERE award_id = ? AND round_no = ? AND voter = ?')
    .bind(id, rodada, eleitor)
    .all();
  return new Map(results.map((r) => [r.category_id, r.target]));
}

/** Guarda o voto e o nome atual de quem recebeu (para mostrar no resultado). */
export const salvarVoto = (DB, id, rodada, eleitor, categoria, alvo, nome) =>
  DB.batch([
    DB.prepare(
      `INSERT INTO votes (award_id, round_no, voter, category_id, target) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (award_id, round_no, voter, category_id) DO UPDATE SET target = excluded.target`,
    ).bind(id, rodada, eleitor, categoria, alvo),
    DB.prepare(
      `INSERT INTO people (award_id, user_id, name) VALUES (?, ?, ?)
       ON CONFLICT (award_id, user_id) DO UPDATE SET name = excluded.name`,
    ).bind(id, alvo, nome),
  ]);

/** Nomes de quem já recebeu voto: Map(ID → apelido no servidor). */
export const pessoas = async (DB, id) =>
  new Map((await DB.prepare('SELECT user_id, name FROM people WHERE award_id = ?').bind(id).all()).results.map((r) => [r.user_id, r.name]));

/** Confirma os votos. O ID de quem confirmou vai para outra tabela, sem o HMAC: diz quem votou, não em quem. */
export const confirmar = (DB, id, rodada, eleitor, usuario) =>
  DB.batch([
    DB.prepare('INSERT OR IGNORE INTO ballots (award_id, round_no, voter) VALUES (?, ?, ?)').bind(id, rodada, eleitor),
    DB.prepare('INSERT OR IGNORE INTO participants (award_id, round_no, user_id) VALUES (?, ?, ?)').bind(id, rodada, usuario),
  ]);

/** IDs do Discord de quem já confirmou os votos numa rodada. */
export const quemConfirmou = async (DB, id, rodada = 0) =>
  (await DB.prepare('SELECT user_id FROM participants WHERE award_id = ? AND round_no = ?').bind(id, rodada).all()).results.map((r) => r.user_id);

/** Guarda quem confirmou antes de existir a tabela participants (descoberto pelo status). */
export const registrarQuemConfirmou = (DB, id, rodada, ids) =>
  DB.batch(ids.map((u) => DB.prepare('INSERT OR IGNORE INTO participants (award_id, round_no, user_id) VALUES (?, ?, ?)').bind(id, rodada, u)));

/** HMACs de quem confirmou numa rodada (só para achar os nomes de quem confirmou antes da lista existir). */
export const chavesConfirmadas = async (DB, id, rodada = 0) =>
  (await DB.prepare('SELECT voter FROM ballots WHERE award_id = ? AND round_no = ?').bind(id, rodada).all()).results.map((r) => r.voter);

export const confirmou = async (DB, id, rodada, eleitor) =>
  !!(await DB.prepare('SELECT 1 AS ok FROM ballots WHERE award_id = ? AND round_no = ? AND voter = ?').bind(id, rodada, eleitor).first());

/** Votos por rodada, pergunta e pessoa, contando só quem confirmou naquela rodada. */
export const contagens = async (DB, id) =>
  (
    await DB.prepare(
      `SELECT v.round_no, v.category_id, v.target, COUNT(*) AS n
         FROM votes v JOIN ballots b ON b.award_id = v.award_id AND b.round_no = v.round_no AND b.voter = v.voter
        WHERE v.award_id = ?
        GROUP BY v.round_no, v.category_id, v.target`,
    )
      .bind(id)
      .all()
  ).results;

export async function participacao(DB, id, rodada = 0) {
  const r = await DB.prepare(
    `SELECT (SELECT COUNT(*) FROM ballots WHERE award_id = ? AND round_no = ?) AS confirmados,
            (SELECT COUNT(DISTINCT voter) FROM votes
              WHERE award_id = ? AND round_no = ?
                AND voter NOT IN (SELECT voter FROM ballots WHERE award_id = ? AND round_no = ?)) AS pendentes`,
  )
    .bind(id, rodada, id, rodada, id, rodada)
    .first();
  return { confirmados: Number(r.confirmados), pendentes: Number(r.pendentes) };
}

export const mudarStatus = (DB, id, status, canal = null) =>
  DB.prepare('UPDATE awards SET status = ?, channel_id = COALESCE(?, channel_id) WHERE id = ?').bind(status, canal, id).run();

export const definirCanalResultado = (DB, id, canal) =>
  DB.prepare('UPDATE awards SET result_channel = ? WHERE id = ?').bind(canal, id).run();

/** Marca o resultado como postado (reveal_pos 0 → 1) só se ninguém marcou antes: evita postar duas vezes num clique duplo. */
export async function avancarRevelacao(DB, id, de, para) {
  const r = await DB.prepare('UPDATE awards SET reveal_pos = ? WHERE id = ? AND reveal_pos = ?').bind(para, id, de).run();
  return r.meta.changes > 0;
}

/** Rodadas de desempate: [{ round_no, category_id, options: [IDs dos empatados] }], em ordem. */
export const rodadas = async (DB, id) =>
  (
    await DB.prepare('SELECT round_no, category_id, options FROM runoffs WHERE award_id = ? ORDER BY round_no, rowid').bind(id).all()
  ).results.map((r) => ({ ...r, options: JSON.parse(r.options) }));

/** Abre uma rodada de desempate com as perguntas empatadas. */
export const abrirDesempate = (DB, id, rodada, itens) =>
  DB.batch([
    ...itens.map((it) =>
      DB.prepare('INSERT INTO runoffs (award_id, round_no, category_id, options) VALUES (?, ?, ?, ?)').bind(
        id,
        rodada,
        it.category_id,
        JSON.stringify(it.options),
      ),
    ),
    DB.prepare("UPDATE awards SET round_no = ?, status = 'aberto' WHERE id = ?").bind(rodada, id),
  ]);

export const apagar = (DB, id) =>
  DB.batch([
    ...['votes', 'ballots', 'participants', 'categories', 'nominees', 'runoffs', 'people', 'past_results'].map((t) =>
      DB.prepare(`DELETE FROM ${t} WHERE award_id = ?`).bind(id),
    ),
    DB.prepare('DELETE FROM awards WHERE id = ?').bind(id),
  ]);
