// Definição dos comandos /awards e /tournament, registrada no Discord por scripts/registrar-comandos.js.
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
      ]),
      sub('categorias', 'Edita as perguntas (uma por linha, até 25)'),
      sub('ver', 'Mostra como está o Awards'),
      sub('abrir', 'Abre a votação e posta o botão Votar neste canal'),
      sub('status', 'Quem já confirmou os votos (sem dizer em quem)'),
      sub('encerrar', 'Fecha a votação e posta o resultado final', [{ type: 7, name: 'canal', description: 'Canal do resultado (padrão: este)', required: false, channel_types: [0, 5] }]),
      sub('desempate', 'Abre uma nova rodada só com as perguntas que empataram (opcional)'),
      sub('apagar', 'Apaga um Awards (pede confirmação)', [
        { type: 3, name: 'awards', description: 'Qual apagar (padrão: o mais recente)', required: false, autocomplete: true },
      ]),
    ],
  },
  {
    name: 'tournament',
    description: 'Organizar um torneio mata-mata com votação',
    type: 1,
    default_member_permissions: '32',
    contexts: [0],
    integration_types: [0],
    options: [
      sub('criar', 'Cria um torneio novo (começa como rascunho)', [
        { type: 3, name: 'nome', description: 'Nome do torneio', required: true, max_length: 80 },
      ]),
      sub('adicionar', 'Adiciona participantes (um por linha)'),
      sub('remover', 'Tira um participante da lista (antes de iniciar)', [
        { type: 3, name: 'participante', description: 'Quem tirar', required: true, autocomplete: true },
      ]),
      sub('participantes', 'Mostra quem está no torneio'),
      sub('iniciar', 'Sorteia a chave e abre a votação neste canal', [
        { type: 4, name: 'confrontos', description: 'Quantos confrontos votar por vez (só da fase atual)', required: true, min_value: 1, max_value: 64 },
        { type: 10, name: 'horas', description: 'Quanto tempo cada lote fica aberto, em horas (ex.: 12 ou 0.5)', required: true, min_value: 0.05, max_value: 720 },
      ]),
      sub('chave', 'Posta a chave atualizada neste canal'),
      sub('fechar', 'Fecha agora o lote de confrontos que está aberto'),
      sub('apagar', 'Apaga o torneio (pede confirmação)'),
    ],
  },
];
