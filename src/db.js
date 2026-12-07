// Consultas ao banco D1 (SQLite da Cloudflare).

export const awardAtual = (DB, guild) =>
  DB.prepare('SELECT * FROM awards WHERE guild_id = ? ORDER BY id DESC LIMIT 1').bind(guild).first();

export const awardsDoServidor = async (DB, guild) =>
  (await DB.prepare('SELECT id, name, status FROM awards WHERE guild_id = ? ORDER BY id DESC').bind(guild).all()).results;

export const awardPorId =(DB, id) => DB.prepare('SELECT * FROM awards WHERE id = ?').bind(id).first();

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

/** Todos os indicados do Awards: a lista geral (category_id null) e as listas próprias de cada pergunta. */
export const indicados = async (DB, id) =>
  (
    await DB.prepare(
      'SELECT id, category_id, position, name, user_id FROM nominees WHERE award_id = ? ORDER BY category_id, position',
    )
      .bind(id)
      .all()
  ).results;

const inserirIndicado = (DB, awardId, categoriaId, k, x) =>
  DB.prepare('INSERT INTO nominees (award_id, category_id, position, name, user_id) VALUES (?, ?, ?, ?, ?)').bind(
    awardId,
    categoriaId ?? null,
    k,
    x.name,
    x.user_id ?? null,
  );

/** Troca uma lista de indicados (categoriaId null = lista geral). Lista vazia apaga a lista própria. */
export async function substituirIndicados(DB, awardId, categoriaId, lista) {
  const apagar =
    categoriaId == null
      ? DB.prepare('DELETE FROM nominees WHERE award_id = ? AND category_id IS NULL').bind(awardId)
      : DB.prepare('DELETE FROM nominees WHERE award_id = ? AND category_id = ?').bind(awardId, categoriaId);
  await DB.batch([apagar, ...lista.map((x, k) => inserirIndicado(DB, awardId, categoriaId, k, x))]);
}

/** Troca as perguntas mantendo as que continuam iguais (e as listas próprias delas). */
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
  for (const c of atuais.filter((c) => !mantidas.has(c.id)))
    comandos.push(
      DB.prepare('DELETE FROM nominees WHERE category_id = ?').bind(c.id),
      DB.prepare('DELETE FROM categories WHERE id = ?').bind(c.id),
    );
  await DB.batch(comandos);
}

/** Copia perguntas e indicados de um Awards para outro (o do ano seguinte). */
export async function copiarListas(DB, de, para) {
  const [cats, inds] = await Promise.all([categorias(DB, de), indicados(DB, de)]);
  const novos = cats.length
    ? await DB.batch(cats.map((c, k) => DB.prepare('INSERT INTO categories (award_id, position, title) VALUES (?, ?, ?)').bind(para, k, c.title)))
    : [];
  const novoId = new Map(cats.map((c, k) => [c.id, novos[k].meta.last_row_id]));
  if (inds.length)
    await DB.batch(inds.map((x) => inserirIndicado(DB, para, x.category_id == null ? null : novoId.get(x.category_id), x.position, x)));
}

export async function votosDoEleitor(DB, id, rodada, eleitor) {
  const { results } = await DB.prepare('SELECT category_id, nominee_id FROM votes WHERE award_id = ? AND round_no = ? AND voter = ?')
    .bind(id, rodada, eleitor)
    .all();
  return new Map(results.map((r) => [r.category_id, r.nominee_id]));
}

export const salvarVoto = (DB, id, rodada, eleitor, categoria, indicado) =>
  DB.prepare(
    `INSERT INTO votes (award_id, round_no, voter, category_id, nominee_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (award_id, round_no, voter, category_id) DO UPDATE SET nominee_id = excluded.nominee_id`,
  )
    .bind(id, rodada, eleitor, categoria, indicado)
    .run();

export const confirmar = (DB, id, rodada, eleitor) =>
  DB.prepare('INSERT OR IGNORE INTO ballots (award_id, round_no, voter) VALUES (?, ?, ?)').bind(id, rodada, eleitor).run();

export const confirmou = async (DB, id, rodada, eleitor) =>
  !!(await DB.prepare('SELECT 1 AS ok FROM ballots WHERE award_id = ? AND round_no = ? AND voter = ?').bind(id, rodada, eleitor).first());

/** Votos por rodada, pergunta e indicado, contando só quem confirmou naquela rodada. */
export const contagens = async (DB, id) =>
  (
    await DB.prepare(
      `SELECT v.round_no, v.category_id, v.nominee_id, COUNT(*) AS n
         FROM votes v JOIN ballots b ON b.award_id = v.award_id AND b.round_no = v.round_no AND b.voter = v.voter
        WHERE v.award_id = ?
        GROUP BY v.round_no, v.category_id, v.nominee_id`,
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

/** Avança a revelação só se ninguém avançou antes (evita prêmio repetido em clique duplo). */
export async function avancarRevelacao(DB, id, de, para) {
  const r = await DB.prepare('UPDATE awards SET reveal_pos = ? WHERE id = ? AND reveal_pos = ?').bind(para, id, de).run();
  return r.meta.changes > 0;
}

/** Rodadas de desempate: [{ round_no, category_id, options: [ids dos indicados] }], em ordem. */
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
    ...['votes', 'ballots', 'categories', 'nominees', 'runoffs'].map((t) => DB.prepare(`DELETE FROM ${t} WHERE award_id = ?`).bind(id)),
    DB.prepare('DELETE FROM awards WHERE id = ?').bind(id),
  ]);
