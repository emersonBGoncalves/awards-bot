-- 2026-12-07: sem lista de indicados. Em cada pergunta, vota-se em qualquer pessoa do servidor, pelo @.
-- A tabela de votos ainda estava vazia quando isto foi aplicado; a tabela nominees deixa de ser usada.
DROP TABLE votes;
CREATE TABLE votes (
  award_id    INTEGER NOT NULL,
  round_no    INTEGER NOT NULL DEFAULT 0,
  voter       TEXT    NOT NULL, -- HMAC do ID de quem votou (nunca o ID em si)
  category_id INTEGER NOT NULL, -- 0 = prêmio final (só em rodada de desempate)
  target      TEXT    NOT NULL, -- ID do Discord de quem recebeu o voto
  PRIMARY KEY (award_id, round_no, voter, category_id)
);

-- Nome de quem recebeu voto (apelido no servidor), para mostrar no resultado.
CREATE TABLE people (
  award_id INTEGER NOT NULL,
  user_id  TEXT    NOT NULL,
  name     TEXT    NOT NULL,
  PRIMARY KEY (award_id, user_id)
);
