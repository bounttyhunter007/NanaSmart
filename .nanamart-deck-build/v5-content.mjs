export const creation = { title: 'Criacionais', singular: 'Criacional', color: '#24538C' };
export const structure = { title: 'Estruturais', singular: 'Estrutural', color: '#06665A' };
export const behavior = { title: 'Comportamentais', singular: 'Comportamental', color: '#69447C' };

export const patterns = [
  {
    name: 'Builder', group: creation,
    where: 'Botão flutuante NanaSmart AI · canto inferior direito',
    lead: 'Um administrador abre o chat e pergunta, por exemplo, “Quais equipamentos estão com alertas?”',
    steps: [
      ['O chat precisa de contexto', 'Para responder sobre os equipamentos, a IA recebe a pergunta junto com dados do sistema, como alertas, ordens e leituras dos sensores.'],
      ['O texto é montado por partes', 'Cada chamada do builder acrescenta um bloco. No fim, build() junta os blocos no texto que será enviado à IA.'],
    ],
    code: [
      ['gemini_api/prompt_director.py', [[8, 10], [16, 18]], [8, 17, 18]],
      ['gemini_api/prompt_builder_pattern.py', [[98, 100]], [99, 100]],
    ],
    files: [
      ['FrontATT/index.html:1374', 'Abre o chat'],
      ['gemini_api/prompt_builder.py:142–144', 'Chama o montador'],
      ['gemini_api/views.py:265–268', 'Escolhe a montagem do chat geral'],
    ],
    note: 'Mostre o botão NanaSmart AI no canto inferior direito. O modo geral é escolhido pelo perfil administrador. Técnico e gestor usam outros fluxos pelo mesmo botão. Na fala, chame o prompt de “texto enviado à IA”. Aponte para as chamadas com_contexto, com_alertas, com_pergunta e, por fim, para o join no método build(). A montagem vem antes da chamada ao Gemini.',
  },
  {
    name: 'Factory Method', group: creation,
    where: 'Equipamentos › Exportar › PDF',
    lead: 'A tela de Equipamentos permite baixar um relatório em PDF, uma planilha Excel ou um arquivo CSV.',
    steps: [
      ['A escolha vem do botão', 'Ao clicar em PDF, a tela pede esse formato. O sistema procura o criador correspondente entre PDF, Excel e CSV.'],
      ['O criador fornece o exportador', 'Cada criador tem o método criar_exportador(). O de PDF entrega um ExportadorPDF. A rotina de download chama exportar() do mesmo jeito para os três formatos.'],
    ],
    code: [
      ['exportacao/utils/creators.py', [[9, 9], [12, 13], [28, 30]], [13, 29, 30]],
      ['exportacao/views.py', [[50, 51]], [50, 51]],
    ],
    files: [
      ['FrontATT/index.html:303–307', 'Botões na tela'],
      ['exportacao/utils/__init__.py:8–10', 'Registro dos formatos'],
      ['exportacao/utils/exporter_factory.py:15–20', 'Localiza o criador'],
    ],
    note: 'Comece mostrando os três botões da lista de equipamentos. A rota GET /api/exportar/equipamentos/pdf/ chega a exportacao/views.py. Mostre que a mesma operação de criação tem implementações distintas nos criadores. Cada exportador sabe gerar seu formato. A lógica do PDF fica em exportacao/utils/pdf_exporter.py.',
  },
  {
    name: 'Singleton', group: creation, origin: 'logging do Python',
    where: 'Ordens de Serviço › Detalhes da ordem › Analisar OS',
    lead: 'Se a análise por IA falhar, o servidor registra o erro em um log, o registro técnico do sistema.',
    steps: [
      ['O que o Python já fornece', 'Um logger é o objeto que registra esses eventos. Ao pedir o mesmo nome, getLogger() devolve o objeto já guardado naquele processo. É um exemplo de instância única por nome.'],
      ['Como o NanaSmart usa', 'O módulo manutencao.views pede seu logger pelo nome e usa esse objeto para registrar a falha e o número da ordem.'],
    ],
    code: [
      ['Python · Lib/logging/__init__.py', [[1393, 1394], [1402, 1405], [1409, 1409]], [1394, 1405],
        { pythonStdlib: 'logging/__init__.py' }],
      ['manutencao/views.py', [[23, 23], [76, 77]], [23, 77]],
    ],
    files: [
      ['manutencao/views.py:23, 59–81', 'Obtém o logger e registra a falha'],
      ['FrontATT/index.html:898', 'Botão Analisar OS'],
    ],
    note: 'O primeiro recorte mostra o CPython 3.12 em Manager.getLogger: busca por nome e guarda no dicionário. No projeto, __name__ vale manutencao.views. Repetir logging.getLogger("manutencao.views") no mesmo processo dá o mesmo objeto. Outros nomes e processos podem ter outros objetos. Se perguntarem sobre banco, explique que o Django usa um gerenciador compartilhado, e as conexões podem ser distintas por thread e alias. O exemplo do slide é o logger por ser mais fácil de demonstrar. Fontes: https://docs.python.org/3/library/logging.html#logging.getLogger e https://docs.djangoproject.com/en/5.2/ref/databases/#persistent-connections',
  },
  {
    name: 'Adapter', group: structure,
    where: 'Botão flutuante NanaSmart AI › Enviar uma pergunta',
    lead: 'Depois de montar o texto do chat, o NanaSmart precisa enviá-lo ao Gemini e trazer a resposta de volta.',
    steps: [
      ['A biblioteca do Google', 'O SDK é a biblioteca que o código usa para conversar com o Gemini. O adaptador prepara a mensagem no formato dessa biblioteca.'],
      ['Como ler Content e Part', 'Content representa a mensagem e indica quem falou. Part é um pedaço dela, aqui o texto da pergunta. Na volta, o adaptador entrega o texto da resposta e o nome do modelo.'],
    ],
    code: [['gemini_api/adapters.py', [[73, 78], [87, 92]], [74, 75, 76, 87, 92]]],
    files: [
      ['gemini_api/views.py:225–231', 'Pede uma resposta para o chat'],
      ['gemini_api/cliente.py:18–31', 'Encaminha a chamada ao adaptador'],
    ],
    note: 'Use a ponte com Builder: primeiro se monta o texto, agora se prepara a chamada ao Gemini. Aponte para role="user", que identifica quem falou, e para Part.from_text. A API do SDK aceita entradas de conveniência e também a estrutura explícita escolhida pelo projeto. No retorno, mostre response.text e model_name. Fonte: https://googleapis.github.io/python-genai/#how-to-structure-contents-argument-for-generate-content',
  },
  {
    name: 'Composite', group: structure, origin: 'objetos Q do Django',
    where: 'Ordens de Serviço › Lista no perfil Técnico',
    lead: 'O técnico vê as ordens da sua empresa que estão atribuídas a ele ou ainda não têm responsável.',
    steps: [
      ['O que é Q?', 'Q é um objeto que representa uma condição do filtro. No código, cada Q guarda uma opção: “atribuída a mim” ou “sem responsável”.'],
      ['Como o Django junta as regras', 'A barra | significa OU. Ela cria outro Q, agora com as duas condições agrupadas. No projeto, esse grupo vale junto com o filtro da empresa.'],
    ],
    code: [
      ['manutencao/visibility.py', [[15, 18]], [15, 17]],
      ['.deps/django/db/models/query_utils.py', [[39, 39], [71, 77]], [71, 72, 73, 77]],
    ],
    files: [
      ['manutencao/views.py:149', 'Aplica o filtro ao abrir a lista'],
      ['.deps/django/db/models/query_utils.py:39, 63–80', 'Implementa a combinação de Q'],
    ],
    note: 'Leia a regra nesta ordem: mesma empresa E (a ordem é minha OU ninguém assumiu). Q é um recurso do Django, e | é o operador do Python que o Django implementa em Q.__or__. O grupo também é um Q e pode entrar em outro grupo. Essa composição é a ideia do padrão. Fonte: https://docs.djangoproject.com/en/5.2/topics/db/queries/#complex-lookups-with-q-objects',
  },
  {
    name: 'Iterator', group: behavior, origin: 'Python e Django',
    where: 'Tendências › Escolher um equipamento e um sensor',
    lead: 'Para avaliar uma tendência de temperatura, o NanaSmart precisa examinar o histórico daquele sensor.',
    steps: [
      ['Quem entrega a próxima leitura?', 'O Django fornece iterator() para percorrer a consulta. No código interno, yield from repassa cada leitura ao laço for do Python.'],
      ['Por que usar aqui?', 'O laço examina o horário e o valor de cada leitura. Ele pode parar assim que reunir leituras suficientes para cobrir o tempo mínimo configurado.'],
    ],
    code: [
      ['telemetria/trend_analysis.py', [[45, 46], [69, 70]], [45, 46, 69]],
      ['.deps/django/db/models/query.py', [[497, 505]], [497, 504]],
    ],
    files: [
      ['telemetria/views.py:156', 'Aciona a análise do sensor'],
      ['telemetria/trend_analysis.py:132–138', 'Ordena e seleciona as leituras'],
    ],
    note: 'O QuerySet é o objeto do Django que representa a consulta. Use a imagem de uma sequência de cartões: para cada leitura, o for pede o próximo cartão. O código pede chunk_size=500, mas esse valor é o tamanho solicitado para lotes, e não a quantidade total de leituras ou a duração da amostra. O modo de busca em lotes depende do banco e do driver. Fonte: https://docs.djangoproject.com/en/5.2/ref/models/querysets/#iterator',
  },
  {
    name: 'Observer', group: behavior, origin: 'sinais do Django',
    where: 'Telemetria › Registrar leitura · resultado em Alertas e Ordens de Serviço',
    lead: 'Exemplo: um sensor registra a temperatura de um motor. O sistema pode alertar e abrir uma tarefa de manutenção.',
    steps: [
      ['1. Salvar a leitura', 'O Django avisa com post_save. Para um sensor ativo, o projeto compara o valor com as faixas de alerta cadastradas e avalia a tendência no histórico.'],
      ['2. Salvar um alerta ativo', 'Outro receptor reage ao alerta. Por limite, abre ou reaproveita uma ordem corretiva. Por tendência, avalia a abertura de uma inspeção preditiva.'],
      ['3. Aplicar a antecedência da O.S.', 'Em Configurar Análise, o gestor pode definir 60 min. Se a tendência confirmada prevê atingir o limite em 45 min, a regra pode abrir a inspeção.'],
    ],
    code: [
      ['telemetria/signals.py', [[9, 14]], [9, 13, 14]],
      ['alertas/signals.py', [[6, 7], [15, 18]], [6, 16, 18]],
    ],
    files: [
      ['telemetria/limit_service.py:25–30, 81–90', 'Faixas configuradas e alerta'],
      ['telemetria/trend_analysis.py:214–216', 'Previsão e antecedência'],
      ['manutencao/services.py:87, 131', 'Abertura das ordens'],
    ],
    note: 'Dê um exemplo de motor aquecendo. Os percentuais por gravidade são definidos no cadastro do sensor. Em Equipamentos, na seção do sensor, use Configurar Análise e mostre Antecedência da O.S. Sigam os dois sinais: salvar a leitura aciona verificações. Quando um alerta ativo é salvo pelo serviço, outro receptor encaminha ao serviço de ordens. O caminho de limite abre ou reutiliza uma corretiva, e o de tendência exige previsão futura, tendência confirmada e horizonte configurado para uma preditiva. Uma tendência pode gerar alerta antes de recomendar intervenção. Quando a previsão é de 45 min e a janela é 60 min, o critério de antecedência passa se a previsão ainda for futura. A decisão vem das regras do backend. Fonte: https://docs.djangoproject.com/en/5.2/ref/signals/#post-save',
  },
  {
    name: 'Strategy', group: behavior,
    where: 'Equipamentos › Detalhes › Consultar critérios da empresa',
    lead: 'Os critérios A, B e C ajudam a classificar o impacto de uma falha do equipamento. Cada perfil tem permissões diferentes nessa tela.',
    steps: [
      ['A mesma tela, ações diferentes', 'O técnico pode consultar os critérios (GET). Um gestor ou administrador autorizado também pode publicar uma revisão (POST).'],
      ['A política toma a decisão', 'O servidor passa o usuário e a ação para can_access(). Aqui vale a política “gestor ou somente leitura”. Outras permissões usam outras políticas com o mesmo método.'],
    ],
    code: [
      ['accounts/permissions.py', [[62, 64]], [63, 64]],
      ['accounts/permission_policies.py', [[26, 27], [34, 37]], [34, 35, 37]],
    ],
    files: [
      ['ativos/views.py:79–81', 'Escolhe a permissão da API'],
      ['accounts/permission_policies.py:57–70', 'Registra as políticas pelo nome'],
    ],
    note: 'Critérios A, B e C são regras para classificar a importância do equipamento na manutenção. GET representa consultar. POST representa tentar cadastrar a revisão. Na política mostrada, a autenticação e o perfil vêm antes dessas verificações, e o serviço também aplica o escopo de empresa. O objeto de permissão escolhe a estratégia e entrega a ela a decisão pela mesma interface can_access. Veja contas de gestor, técnico e operador em accounts/permission_policies.py.',
  },
];
