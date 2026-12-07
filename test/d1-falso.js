// Imitação mínima do D1 da Cloudflare em cima do SQLite embutido do Node, para os testes.
import { DatabaseSync } from 'node:sqlite';

export function criarD1(sqlInicial) {
  const banco = new DatabaseSync(':memory:');
  banco.exec(sqlInicial);
  const prepare = (sql) => {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async all() {
        return { results: banco.prepare(sql).all(...args).map((r) => ({ ...r })) };
      },
      async first() {
        const r = banco.prepare(sql).get(...args);
        return r ? { ...r } : null;
      },
      async run() {
        const r = banco.prepare(sql).run(...args);
        return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      },
    };
    return stmt;
  };
  return {
    prepare,
    banco,
    async batch(stmts) {
      banco.exec('BEGIN');
      try {
        const saida = [];
        for (const s of stmts) saida.push(await s.run());
        banco.exec('COMMIT');
        return saida;
      } catch (e) {
        banco.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
