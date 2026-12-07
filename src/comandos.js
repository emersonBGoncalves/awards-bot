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
      sub('ver', 'Mostra como está o Awards'),
      sub('abrir', 'Abre a votação e posta o botão Votar neste canal'),
      sub('status', 'Quantas pessoas já votaram (sem dizer quem nem em quem)'),
      sub('encerrar', 'Fecha a votação e posta os botões da revelação', [{ type: 7, name: 'canal', description: 'Canal do aviso e da revelação (padrão: este)', required: false, channel_types: [0, 5] }]),
      sub('desempate', 'Abre uma nova rodada só com as perguntas que empataram (opcional)'),
      sub('apagar', 'Apaga um Awards (pede confirmação)', [
        { type: 3, name: 'awards', description: 'Qual apagar (padrão: o mais recente)', required: false, autocomplete: true },
      ]),
    ],
  },
];
