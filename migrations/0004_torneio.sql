-- 2026-12-10: /tournament, torneio mata-mata com votação por lotes de confrontos.
-- Status do torneio: rascunho (cadastrando participantes) -> andamento -> encerrado.
CREATE TABLE tournaments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT    NOT NULL,
  name       TEXT    NOT NULL,
  status     TEXT    NOT NULL DEFAULT 'rascunho',
  channel_id TEXT,              -- canal onde o torneio foi iniciado (votação e chave saem lá)
  per_batch  INTEGER,           -- quantos confrontos por lote
  hours      REAL,              -- quanto tempo cada lote fica aberto
  size       INTEGER,           -- tamanho da chave (potência de 2)
  created_by TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX tournaments_guild ON tournaments (guild_id, id);

CREATE TABLE tournament_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL,
  name          TEXT    NOT NULL
);
CREATE INDEX tournament_entries_t ON tournament_entries (tournament_id, id);

-- Um confronto da chave: fase (round, 0 = 1ª fase) e posição (slot) dentro da fase.
-- status: aguardando (falta saber quem joga), pronto, votando, empate (esperando quem organiza), decidido.
-- attempt sobe a cada revotação de um empate; os votos de cada tentativa ficam separados.
CREATE TABLE tournament_matches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL,
  round         INTEGER NOT NULL,
  slot          INTEGER NOT NULL,
  a_entry       INTEGER,
  b_entry       INTEGER,
  winner        INTEGER,
  status        TEXT    NOT NULL DEFAULT 'aguardando',
  bye           INTEGER NOT NULL DEFAULT 0, -- 1 = passou direto (sem adversário)
  decided_by    TEXT,                       -- quem organiza e escolheu quem passou num empate
  attempt       INTEGER NOT NULL DEFAULT 0,
  votes_a       INTEGER,
  votes_b       INTEGER,
  batch_id      INTEGER,
  UNIQUE (tournament_id, round, slot)
);
CREATE INDEX tournament_matches_batch ON tournament_matches (batch_id);

-- Lote de confrontos votados ao mesmo tempo. Só pode haver um lote aberto por torneio.
CREATE TABLE tournament_batches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL,
  number        INTEGER NOT NULL,
  round         INTEGER NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'aberto',
  opened_at     INTEGER NOT NULL,
  closes_at     INTEGER NOT NULL,
  messages      TEXT              -- JSON: [{ id, matches: [ids] }] das mensagens de votação, para fechar os botões
);
CREATE UNIQUE INDEX tournament_batches_aberto ON tournament_batches (tournament_id) WHERE status = 'aberto';
CREATE INDEX tournament_batches_prazo ON tournament_batches (status, closes_at);

-- Voto secreto: voter é o HMAC do ID de quem votou (nunca o ID em si). choice = 'a' ou 'b'.
CREATE TABLE tournament_votes (
  match_id INTEGER NOT NULL,
  attempt  INTEGER NOT NULL,
  voter    TEXT    NOT NULL,
  choice   TEXT    NOT NULL,
  PRIMARY KEY (match_id, attempt, voter)
) WITHOUT ROWID;
