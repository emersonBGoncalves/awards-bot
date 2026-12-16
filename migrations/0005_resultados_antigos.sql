-- 2026-12-16: resultados dos Awards de antes do bot, tirados dos textos que foram postados no Discord.
-- Esses anos não têm votos por pessoa: só quem ganhou cada pergunta e com quantos votos.
-- Os dados ficam só no banco (os nomes dos amigos não vão para o repositório).
CREATE TABLE past_results (
  award_id    INTEGER NOT NULL,
  category_id INTEGER NOT NULL, -- 0 = prêmio final
  position    INTEGER NOT NULL, -- 0, 1... quando deu empate
  user_id     TEXT,             -- ID do Discord; NULL = só o nome (quem saiu do servidor, ou "ninguém")
  name        TEXT    NOT NULL, -- nome como estava no texto
  votes       INTEGER,          -- votos de quem ganhou; no prêmio final, só quando ele foi votado
  prizes      INTEGER,          -- prêmio final: quantas perguntas a pessoa ganhou, quando o texto dizia
  tiebreak    INTEGER NOT NULL DEFAULT 0, -- 1 = decidido no desempate (o placar dele não foi guardado)
  PRIMARY KEY (award_id, category_id, position)
) WITHOUT ROWID;
