-- Um Awards por vez em cada servidor (guild). Status: rascunho -> aberto -> encerrado.
-- round_no: 0 = votação principal; 1, 2... = rodadas de desempate.
CREATE TABLE awards (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id    TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  final_title TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'rascunho',
  round_no    INTEGER NOT NULL DEFAULT 0,
  channel_id  TEXT,
  result_channel TEXT, -- canal onde saem o encerramento, a revelação e o resumo (escolhido no /awards encerrar)
  created_by  TEXT    NOT NULL,
  created_at  INTEGER NOT NULL,
  reveal_pos  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX awards_guild ON awards (guild_id, id);

CREATE TABLE categories (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  award_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  title    TEXT    NOT NULL
);
CREATE INDEX categories_award ON categories (award_id, position);

-- Indicados: category_id NULL = lista geral (vale para toda pergunta sem lista própria).
-- user_id preenchido = pessoa escolhida pelo @ (name guarda o apelido dela no servidor);
-- user_id NULL = nome escrito à mão.
CREATE TABLE nominees (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  award_id    INTEGER NOT NULL,
  category_id INTEGER,
  position    INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  user_id     TEXT
);
CREATE INDEX nominees_award ON nominees (award_id, category_id, position);

-- "voter" nunca é o ID do Discord: é um HMAC-SHA256 do ID com um segredo do bot.
-- Assim o banco sabe que a mesma pessoa não votou duas vezes, mas não diz quem é.
-- category_id 0 = prêmio final (só aparece em rodada de desempate).
CREATE TABLE votes (
  award_id    INTEGER NOT NULL,
  round_no    INTEGER NOT NULL DEFAULT 0,
  voter       TEXT    NOT NULL,
  category_id INTEGER NOT NULL,
  nominee_id  INTEGER NOT NULL,
  PRIMARY KEY (award_id, round_no, voter, category_id)
);

-- Quem clicou em "Confirmar votos" em cada rodada. Só os votos confirmados entram na apuração.
CREATE TABLE ballots (
  award_id INTEGER NOT NULL,
  round_no INTEGER NOT NULL DEFAULT 0,
  voter    TEXT    NOT NULL,
  PRIMARY KEY (award_id, round_no, voter)
);

-- Perguntas de cada rodada de desempate e os indicados empatados (JSON com os ids).
CREATE TABLE runoffs (
  award_id    INTEGER NOT NULL,
  round_no    INTEGER NOT NULL,
  category_id INTEGER NOT NULL,
  options     TEXT    NOT NULL,
  PRIMARY KEY (award_id, round_no, category_id)
);
