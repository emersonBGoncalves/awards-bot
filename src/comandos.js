// Definição do comando /awards, registrada no Discord por scripts/registrar-comandos.js.
// default_member_permissions "32" = Gerenciar Servidor: só quem organiza vê o comando.
// Quem só vai votar não precisa de comando nenhum, basta clicar no botão "Votar".

const sub = (name, description, options = []) => ({ type: 1, name, description, options });

export const COMANDOS = [
  {
    name: 'awards',
    description: 'Organizar o Awards do servidor',
    type: 1,
    default_member_permissions: '32',
    contexts: [0],
    integration_types: [0],
    options: [
      sub('criar', 'Cria um Awards novo (começa como rascunho)', [
        { type: 3, name: 'nome', description: 'Padrão: Awards + o ano atual', required: false, max_length: 80 },
        { type: 3, name: 'premio_final', description: 'Padrão: Melhor "amigo" do ano', required: false, max_length: 120 },
      ]),
      sub('categorias', 'Edita as perguntas (uma por linha, até 25)'),
      sub('indicados', 'Edita quem pode ser votado, pelo @ ou por nome (até 25)', [
        {
          type: 3,
          name: 'categoria',
          description: 'Lista só para esta pergunta (sem isso, edita a lista geral)',
          required: false,
          autocomplete: true,
        },
      ]),
      sub('ver', 'Mostra como está o Awards'),
      sub('abrir', 'Abre a votação e posta o botão Votar neste canal'),
      sub('status', 'Quantas pessoas já votaram (sem dizer quem nem em quem)'),
      sub('encerrar', 'Fecha a votação', [{ type: 7, name: 'canal', description: 'Canal onde saem o aviso, a revelação e o resumo (padrão: este)', required: false, channel_types: [0, 5] }]),
      sub('desempate', 'Abre uma nova rodada só com as perguntas que empataram (opcional)'),
      sub('revelar', 'Revela os prêmios um por um', [{ type: 7, name: 'canal', description: 'Canal da revelação (padrão: o escolhido no encerrar, ou este)', required: false, channel_types: [0, 5] }]),
      sub('resumo', 'Posta o resultado completo em texto, para guardar', [{ type: 7, name: 'canal', description: 'Canal do resumo (padrão: o escolhido no encerrar, ou este)', required: false, channel_types: [0, 5] }]),
      sub('apagar', 'Apaga um Awards (pede confirmação)', [
        { type: 3, name: 'awards', description: 'Qual apagar (padrão: o mais recente)', required: false, autocomplete: true },
      ]),
    ],
  },
];
