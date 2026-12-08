-- 2026-12-08: o /awards status lista quem já confirmou os votos.
-- Tabela à parte, sem o HMAC: diz QUEM confirmou, mas não liga a pessoa aos votos dela.
CREATE TABLE participants (
  award_id INTEGER NOT NULL,
  round_no INTEGER NOT NULL DEFAULT 0,
  user_id  TEXT    NOT NULL, -- ID do Discord de quem confirmou
  PRIMARY KEY (award_id, round_no, user_id)
) WITHOUT ROWID;
