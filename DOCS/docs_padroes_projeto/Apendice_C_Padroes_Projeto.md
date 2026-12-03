# Apêndice C - Linguagem de Programação III

Este apêndice reúne as análises, modelagens e evidências de aplicação dos padrões de projeto considerados no desenvolvimento do NanaSmart. Os conteúdos apresentados contemplam as decisões relacionadas aos padrões criacionais e estruturais, bem como a aplicação dos padrões comportamentais exigidos nesta fase do projeto, tomando como referência os oito padrões selecionados para a apresentação do sistema (`Builder`, `Factory Method`, `Singleton`, `Adapter`, `Composite`, `Iterator`, `Observer` e `Strategy`). Cada seção apresenta a explicação do padrão, sua justificativa, as classes participantes, sua aplicação no sistema, a localização exata dos arquivos e trechos reais extraídos do código-fonte atual.

---

## C.1. Padrões Criacionais

Os padrões criacionais estão relacionados à forma como os objetos são criados e organizados dentro de uma aplicação. No NanaSmart, foram identificados os padrões **Builder**, **Factory Method** e **Singleton**, utilizados na construção de prompts enviados à inteligência artificial, na criação de objetos de exportação de relatórios e no gerenciamento compartilhado de loggers, respectivamente.

### C.1.1. Builder

O padrão Builder permite construir objetos complexos de forma organizada, separando as etapas de sua criação da representação final. No NanaSmart, foi utilizado na construção dos prompts enviados aos recursos de inteligência artificial, permitindo adicionar diferentes informações e partes opcionais sem concentrar toda a lógica de montagem em um único ponto.

**Justificativa:** A construção dos prompts varia conforme o fluxo solicitado (chat geral, análise de ordens de serviço, ordens sem atribuição, análise financeira e análise de tendência) e envolve diferentes blocos de dados e partes opcionais. O Builder organiza essa construção em etapas reutilizáveis e evita a repetição da lógica de montagem, truncamento e formatação dos textos.

**Classes participantes:** `PromptBuilder`, `PromptBuilderConcreto`, `PromptDirector` e `Prompt` (acionados pelas funções de montagem em `gemini_api/prompt_builder.py` e pelas views em `gemini_api/views.py`).

**Aplicação no NanaSmart:** O `PromptBuilder` define o contrato das etapas de montagem (`com_contexto`, `com_alertas`, `com_ordens`, `com_telemetria`, `com_financeiro`, `com_instrucoes`, `com_pergunta`, `reset` e `build`). O `PromptDirector` coordena essas etapas em receitas específicas (`montar_chat`, `montar_analise_os`, `montar_ordens_nao_atribuidas`, `montar_financeiro` e `montar_tendencia`), enquanto o `PromptBuilderConcreto` formata os blocos, limita listas longas com `_truncar` e entrega o objeto `Prompt` com o texto final via `build()`.

**Localização no código:**
- `gemini_api/prompt.py:1–9` — Classe produto `Prompt` e método `obter_texto()`.
- `gemini_api/prompt_builder_pattern.py:4–103` — Contrato `PromptBuilder` (`4–39`) e construtor concreto `PromptBuilderConcreto` (`42–103`, com `com_financeiro` em `83–89` e `build` em `101–103`).
- `gemini_api/prompt_director.py:4–57` — `PromptDirector` com as receitas `montar_chat` (`6–18`), `montar_analise_os` (`21–28`), `montar_ordens_nao_atribuidas` (`31–37`), `montar_financeiro` (`40–48`) e `montar_tendencia` (`51–57`).
- `gemini_api/prompt_builder.py:309–311, 323–325, 335–337, 350–352, 409–411` — Funções de montagem acionando `PromptBuilderConcreto` e `PromptDirector`.
- `gemini_api/views.py:270–273` — `GeminiChatView` vinculando `prompt_builder = build_chat_prompt`.
- `FrontATT/index.html:2746–2753` — Botão flutuante **NanaSmart AI** na interface.

**Como está no código:**

```python
# gemini_api/prompt_director.py:40-57
    @staticmethod
    def montar_financeiro(builder: PromptBuilder, context: dict, context_str: str, instruction: str, message: str) -> Prompt:
        builder.reset()
        builder.com_contexto(context_str)
        financial = context.get('financial_summary', {})
        if financial.get('top_equipment_costs'):
            builder.com_financeiro(financial['top_equipment_costs'], "EQUIPAMENTOS COM MAIOR CUSTO")
        builder.com_instrucoes(instruction)
        builder.com_pergunta(message)
        return builder.build()

    @staticmethod
    def montar_tendencia(builder: PromptBuilder, context_str: str, instruction: str, message: str = "") -> Prompt:
        builder.reset()
        builder.com_contexto(context_str)
        builder.com_instrucoes(instruction)
        if message and message.strip():
            builder.com_pergunta(message)
        return builder.build()
```

```python
# gemini_api/prompt_builder_pattern.py:101-103 e gemini_api/prompt_builder.py:309-311
    def build(self) -> Prompt:
        resultado = "\n".join(self._blocos)
        return Prompt(resultado)

    # Em build_chat_prompt:
    builder = PromptBuilderConcreto()
    prompt = PromptDirector.montar_chat(builder, context, context_str, message)
    return prompt.obter_texto()
```

---

### C.1.2. Factory Method

O padrão Factory Method permite delegar a criação de objetos para subclasses criadoras especializadas, mantendo a rotina solicitante desacoplada das classes concretas instanciadas. No NanaSmart, foi utilizado para organizar a criação dos exportadores de relatórios, separando essa responsabilidade das views que atendem às solicitações de download.

**Justificativa:** A lógica de geração de arquivos em PDF, Excel e CSV possui dependências e formatações próprias (`reportlab`, `openpyxl` e `csv`), devendo permanecer isolada da camada HTTP que prepara os dados. O uso de uma hierarquia de criadores com `criar_exportador()` e de uma fábrica de resolução permite selecionar o formato solicitado de forma uniforme sem repetir condicionais de instanciação nos endpoints.

**Classes participantes:** `Exportador`, `ExportadorPDF`, `ExportadorExcel`, `ExportadorCSV`, `CriadorExportador`, `CriadorExportadorPDF`, `CriadorExportadorExcel`, `CriadorExportadorCSV` e `ExportadorFactory`.

**Aplicação no NanaSmart:** A classe abstrata `CriadorExportador` declara o método de fábrica `criar_exportador()` e também oferece a operação comum `exportar(...)`, que obtém o produto pelo método de fábrica e executa a geração do arquivo. As subclasses `CriadorExportadorCSV`, `CriadorExportadorExcel` e `CriadorExportadorPDF` instanciam, respectivamente, `ExportadorCSV`, `ExportadorExcel` e `ExportadorPDF`, todos aderentes ao contrato `Exportador`. Os criadores são registrados por formato em `exportacao/utils/__init__.py`, e `ExportadorFactory.criar(formato)` normaliza a chave do formato, localiza o criador registrado e delega a criação a `criador_cls().criar_exportador()`. Na API, `_despachar_formato` (`exportacao/views.py`) solicita o exportador à fábrica e chama `exportador.exportar(...)` de maneira única para os três formatos.

**Localização no código:**
- `exportacao/utils/base_exporter.py:4–7` — Contrato base `Exportador`.
- `exportacao/utils/creators.py:10–36` — `CriadorExportador` (`10–21`, com `criar_exportador` e `exportar`) e criadores concretos (`24–36`).
- `exportacao/utils/exporter_factory.py:4–24` — `ExportadorFactory` (`_normalizar_formato`, `registrar` e `criar`).
- `exportacao/utils/__init__.py:8–10` — Registro dos formatos `'csv'`, `'excel'` e `'pdf'`.
- `exportacao/utils/csv_exporter.py:8`, `exportacao/utils/excel_exporter.py:11`, `exportacao/utils/pdf_exporter.py:20` — Exportadores concretos.
- `exportacao/views.py:47–56` — `_despachar_formato` solicitando o exportador via `ExportadorFactory.criar(formato)`.
- `FrontATT/index.html:324–326` — Botões `PDF`, `Excel` e `CSV` na tela de Equipamentos.

**Como está no código:**

```python
# exportacao/utils/creators.py:10-36
class CriadorExportador(ABC):
    """Creator do Factory Method para uma família de exportadores."""

    @abstractmethod
    def criar_exportador(self) -> Exportador:
        """Cria o exportador escolhido pelo criador concreto."""
        raise NotImplementedError

    def exportar(self, nome: str, titulo: str, colunas: list, linhas: list) -> HttpResponse:
        """Executa a exportação delegando a criação do produto ao Factory Method."""
        exportador = self.criar_exportador()
        return exportador.exportar(nome, titulo, colunas, linhas)


class CriadorExportadorCSV(CriadorExportador):
    def criar_exportador(self) -> ExportadorCSV:
        return ExportadorCSV()


class CriadorExportadorExcel(CriadorExportador):
    def criar_exportador(self) -> ExportadorExcel:
        return ExportadorExcel()


class CriadorExportadorPDF(CriadorExportador):
    def criar_exportador(self) -> ExportadorPDF:
        return ExportadorPDF()
```

```python
# exportacao/views.py:47-52
def _despachar_formato(formato, nome, titulo, colunas, linhas):
    """Despacha para o exporter correto baseado no formato solicitado."""
    try:
        exportador = ExportadorFactory.criar(formato)
        return exportador.exportar(nome, titulo, colunas, linhas)
```

---

### C.1.3. Singleton

O padrão Singleton busca garantir uma instância compartilhada de determinado recurso, permitindo seu acesso por diferentes partes da aplicação. No NanaSmart, esse conceito é aplicado por meio do mecanismo padrão de logging do Python, que gerencia e reutiliza instâncias de `Logger` identificadas pelo nome dentro do processo, centralizando o registro de eventos e falhas da aplicação.

**Justificativa:** O registro técnico de execução e de falhas precisa ser acessível por diferentes módulos do sistema, mantendo configuração e gerenciamento centralizados de informações, avisos e erros. Utilizar o módulo padrão `logging` do Python garante a reutilização da mesma instância por nome no processo, evitando a criação manual de uma estrutura Singleton redundante.

**Classes participantes:** Não há classes próprias do NanaSmart responsáveis pela implementação do padrão; utilizam-se os recursos disponibilizados pelo módulo padrão `logging` do Python (`logging.getLogger` e o gerenciador interno `logging.Manager`).

**Aplicação no NanaSmart:** Os módulos do backend solicitam seu logger por meio de `logging.getLogger(__name__)` (ou por nome explícito em scripts), de modo que chamadas repetidas com o mesmo nome retornam o mesmo objeto `Logger` no processo. Em `manutencao/views.py`, o logger registra exceções quando ocorre falha na análise por IA de uma ordem de serviço (`analise_ia`). Da mesma forma, `gemini_api/views.py` registra falhas na geração de respostas em `GeminiBaseView.post`, `app/exceptions.py` registra erros de acesso ao banco na API e `analisar_tendencias.py` registra falhas individuais durante a varredura periódica de sensores.

**Localização no código:**
- `manutencao/views.py:24, 91–92` — Obtenção do logger (`24`) e registro de erro em `analise_ia` (`91–92`).
- `gemini_api/views.py:35, 265–267` — Obtenção do logger (`35`) e registro de falhas na geração de resposta da IA (`265–267`).
- `app/exceptions.py:8, 16` — Registro centralizado de erros de conexão/operação com o banco de dados.
- `telemetria/management/commands/analisar_tendencias.py:9, 27` — Logger utilizado no comando de análise de tendências.
- `scripts/simulador_realtime.py:18` — Obtenção de logger nomeado `'simulador_realtime'`.
- `FrontATT/index.html:2134` — Botão **Analisar OS** nos detalhes da ordem de serviço.

**Como está no código:**

```python
# manutencao/views.py:21-24 e 91-95
import logging

logger = logging.getLogger(__name__)

# Dentro de OrdemServicoViewSet.analise_ia:
        except Exception:
            logger.exception('Falha na análise por IA da OS %s', order.pk)
            return Response(
                {'detail': 'Não foi possível gerar a análise. Tente novamente.'}, status=502,
            )
```

```python
# gemini_api/views.py:35 e 262-267
logger = logging.getLogger(__name__)

# Dentro de GeminiBaseView.post:
        try:
            response_text, model_used = self.run_gemini(system_instruction, user_prompt, history)
            return Response({"response": response_text, "model_used": model_used})
        except Exception as e:
            logger.exception("Erro ao gerar resposta da IA em %s", self.__class__.__name__)
            return Response({"response": f"Erro ao gerar resposta da IA: {e}"})
```

---

## C.2. Padrões Estruturais

Os padrões estruturais estão relacionados à organização e à composição dos elementos de software, facilitando a integração entre componentes e a construção de estruturas mais complexas. No NanaSmart, foram identificados os padrões **Adapter** e **Composite**, associados à adaptação de interface com o SDK externo de inteligência artificial e à composição de condições de consulta no ORM do Django.

### C.2.1. Adapter

O padrão Adapter permite converter a interface de um componente para outra interface esperada pelo sistema cliente, possibilitando a comunicação entre elementos com contratos ou formatos distintos. No NanaSmart, o padrão é aplicado para integrar as views e serviços do backend ao SDK externo Google GenAI (`google-genai`).

**Justificativa:** As views e serviços do NanaSmart operam com dados simples da aplicação (instrução de sistema em texto, prompt textual e histórico representado por lista de dicionários com `role` e `text`), enquanto a biblioteca oficial `google-genai` exige tipos específicos do SDK (`types.Content`, `types.Part`, `types.GenerateContentConfig`) e tratamento de fallback entre modelos candidatos. Isolar essa tradução em um adaptador evita espalhar dependências e conversões do SDK pelas views do sistema.

**Classes participantes:** `AssistenteAdapter` (contrato abstrato da aplicação), `GeminiAdapter` (adaptador concreto para o SDK `google-genai`) e a função de composição `get_ai_adapter()` em `gemini_api/adapters.py`, além das funções de compatibilidade em `gemini_api/cliente.py` (`generate_content`, `is_gemini_available`) consumidas por `GeminiBaseView.run_gemini` (`gemini_api/views.py`) e `OrdemServicoViewSet.analise_ia` (`manutencao/views.py`).

**Aplicação no NanaSmart:** Após a montagem do prompt, as views acionam `generate_content(...)` em `gemini_api/cliente.py`, que encaminha a solicitação ao `GeminiAdapter` fornecido por `get_ai_adapter()`. Internamente, `GeminiAdapter` separa a tradução em dois métodos auxiliares: `_build_contents` converte o histórico e o prompt do usuário em objetos `types.Content` (com `role="user"` ou `"model"`) contendo `types.Part.from_text(...)`, e `_build_config` monta `types.GenerateContentConfig` (incluindo `system_instruction`, `temperature` e, quando solicitados, `response_mime_type` e `response_schema`/`response_json_schema`). Em seguida, `generate_content` chama `client.models.generate_content(...)` com fallback entre modelos candidatos e retorna à aplicação uma tupla simples `(response.text, model_name)`.

**Localização no código:**
- `gemini_api/adapters.py:8–26` — Contrato abstrato `AssistenteAdapter`.
- `gemini_api/adapters.py:29–141` — `GeminiAdapter` (`_build_contents` em `45–64`, `_build_config` em `66–85` e `generate_content` em `87–141`).
- `gemini_api/adapters.py:144–146` — Função de composição `get_ai_adapter()`.
- `gemini_api/cliente.py:18–38` — Função `generate_content(...)` delegando ao adaptador.
- `gemini_api/views.py:230–236` — `GeminiBaseView.run_gemini` solicitando resposta via adaptador.
- `manutencao/views.py:82–88` — `OrdemServicoViewSet.analise_ia` consumindo `generate_content(...)`.

**Como está no código:**

```python
# gemini_api/adapters.py:45-64
    def _build_contents(self, user_prompt: str, history=None) -> list[types.Content]:
        """Converte o histórico e o prompt da aplicação para o formato Content/Part do SDK."""
        contents = []
        if history:
            for item in history:
                role = "user" if item.get("role") == "user" else "model"
                contents.append(
                    types.Content(
                        role=role,
                        parts=[types.Part.from_text(text=item.get("text", ""))],
                    )
                )

        contents.append(
            types.Content(
                role="user",
                parts=[types.Part.from_text(text=user_prompt)],
            )
        )
        return contents
```

```python
# gemini_api/adapters.py:108-124
        contents = self._build_contents(user_prompt, history=history)
        config = self._build_config(
            system_instruction=system_instruction,
            temperature=temperature,
            response_mime_type=response_mime_type,
            response_schema=response_schema,
        )

        last_error = None
        for model_name in model_candidates:
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
                return response.text, model_name
```

---

### C.2.2. Composite

O padrão Composite permite combinar elementos individuais em estruturas compostas em árvore, possibilitando tratar condições simples e agrupamentos de maneira uniforme. No NanaSmart, esse conceito é utilizado por meio dos objetos `Q` do Django (`django.db.models.Q`), que permitem compor expressões de filtro complexas para consultas ao banco de dados.

**Justificativa:** As consultas do sistema precisam combinar múltiplos critérios de filtragem — como isolamento por empresa aliado a regras de visibilidade por perfil ou filtros por origem de abertura de O.S. — sem fragmentar consultas ou escrever SQL manual. Os objetos `Q` do Django permitem agrupar condições individuais e subgrupos lógicos de forma declarativa, sendo avaliados uniformemente pela árvore de filtros do ORM.

**Classes participantes:** `Q`, disponibilizada pelo módulo `django.db.models` (operando sobre a árvore interna `WhereNode` e folhas `Lookup` do ORM do Django), utilizada em funções de escopo e filtros do projeto como `visible_work_orders` (`manutencao/visibility.py`) e `OrdemServicoFilter` (`manutencao/filters.py`).

**Aplicação no NanaSmart:** Na listagem de ordens de serviço, a função `visible_work_orders` inicia a condição com o filtro de empresa (`Q(equipamento__empresa_id=user.empresa_id)`) e, quando o usuário possui perfil `'tecnico'`, compõe essa condição com o subgrupo `Q(responsavel=user) | Q(responsavel__isnull=True)` usando o operador `&=`, resultando na expressão composta: mesma empresa **E** (atribuída ao técnico **OU** sem responsável). Internamente, os operadores `&` (`__and__`), `|` (`__or__`) e `~` (`__invert__`) combinam objetos `Q` em novos objetos `Q` compostos, convertidos pelo ORM em nós `WhereNode` percorridos recursivamente na geração da consulta SQL. Outras composições também são empregadas em `manutencao/filters.py`, `alertas/filters.py` e `exportacao/views.py`.

**Localização no código:**
- `manutencao/visibility.py:7–18` — `visible_work_orders`, compondo `condicao &= Q(responsavel=user) | Q(responsavel__isnull=True)` nas linhas `15–18`.
- `manutencao/views.py:183–193` — `OrdemServicoViewSet.get_queryset` aplicando `visible_work_orders` na linha `193` (e uso de `Q` no resumo da fila na linha `127`).
- `manutencao/filters.py:30–44` — Composições de `Q` com `|`, `&` e `~` para filtragem por origem e sensor.
- `django.db.models.query_utils.Q` (Django 5.2.12, linhas `39`, `63–80`) — Implementação de `Q`, `_combine` e `__or__`.

**Como está no código:**

```python
# manutencao/visibility.py:7-18
def visible_work_orders(user, queryset=None):
    qs = OrdemServico.objects.all() if queryset is None else queryset
    if user.tipo_usuario not in ('admin', 'gestor', 'tecnico'):
        return qs.none()
    if user.tipo_usuario == 'admin':
        return qs
    if not user.empresa_id:
        return qs.none()
    condicao = Q(equipamento__empresa_id=user.empresa_id)
    if user.tipo_usuario == 'tecnico':
        condicao &= Q(responsavel=user) | Q(responsavel__isnull=True)
    return qs.filter(condicao)
```

---

## C.3. Padrões Comportamentais

Os padrões comportamentais estão relacionados à organização das interações e responsabilidades entre os elementos de software, definindo como os componentes executam ações, reagem a eventos e selecionam comportamentos. No NanaSmart, foram identificados os padrões **Iterator**, **Observer** e **Strategy**, associados aos mecanismos de iteração do Python e Django, aos sinais (`signals`) do Django e às políticas intercambiáveis de permissão da API.

### C.3.1. Iterator

O padrão Iterator permite percorrer coleções de elementos de maneira sequencial, sem exigir que o código consumidor conheça ou manipule os detalhes internos da estrutura percorrida. No NanaSmart, utilizam-se o protocolo de iteração da linguagem Python e o método `QuerySet.iterator()` do Django para percorrer registros de telemetria e conjuntos de sensores.

**Justificativa:** A análise de tendências de sensores examina históricos de leituras em ordem cronológica reversa, acumulando estatísticas e podendo interromper o percurso assim que os critérios mínimos de quantidade e cobertura temporal forem atendidos. O uso de `QuerySet.iterator()` integrado ao laço `for` do Python permite consumir os registros sob demanda, sem manter o cache padrão completo do `QuerySet` e sem criar classes iteradoras manuais redundantes.

**Classes participantes:** Mecanismos de iteração da linguagem Python (protocolo iterador / laço `for`) e `QuerySet.iterator()` disponibilizado pelo Django (`django.db.models.query.QuerySet`), consumidos pelas rotinas de análise em `telemetria/trend_analysis.py` e no comando `analisar_tendencias.py`.

**Aplicação no NanaSmart:** Quando a análise de tendência de um sensor é solicitada via `telemetria/views.py` (ou na sincronização automática de tendências), `analyze_sensor_trend` constrói o `QuerySet` filtrado e ordenado das leituras e o envia para `_select_sample`. Essa função percorre os registros com `for row in rows.iterator(chunk_size=ITERATOR_CHUNK_SIZE):` (com `ITERATOR_CHUNK_SIZE = 500`), avalia timestamp e valor, acumula estatísticas e interrompe o percurso antecipadamente (`break`) quando atinge o limite de leituras e a duração mínima configurada (`duracao_minima_minutos`). O mesmo recurso é empregado em `analisar_tendencias.py` para percorrer os IDs de sensores ativos.

**Localização no código:**
- `telemetria/trend_analysis.py:9, 34–72` — Constante `ITERATOR_CHUNK_SIZE = 500` (`9`) e `_select_sample` com `rows.iterator(chunk_size=ITERATOR_CHUNK_SIZE)` (`47`) e parada antecipada (`71–72`).
- `telemetria/trend_analysis.py:134–140` — Construção do `QuerySet` ordenado e chamada a `_select_sample`.
- `telemetria/views.py:156` — Endpoint acionando `analyze_sensor_trend`.
- `telemetria/management/commands/analisar_tendencias.py:19` — Iteração sobre IDs de sensores ativos via `.iterator()`.
- `django.db.models.query.QuerySet.iterator` (Django 5.2.12, linha `512`) — Implementação de `iterator()` no ORM do Django.

**Como está no código:**

```python
# telemetria/trend_analysis.py:9 e 46-72
ITERATOR_CHUNK_SIZE = 500

# Dentro de _select_sample:
    duration_seconds = minimum_minutes * 60
    for row in rows.iterator(chunk_size=ITERATOR_CHUNK_SIZE):
        stamp, value = row['timestamp'], row['valor']
        if value is None or not math.isfinite(value) or stamp == previous_stamp:
            continue
        ...
        if len(recent) == maximum and seconds >= duration_seconds:
            break
```

---

### C.3.2. Observer

O padrão Observer permite que alterações ou eventos em determinado componente sejam comunicados automaticamente a outros elementos interessados, sem exigir acoplamento direto do emissor com cada reação subsequente. No NanaSmart, esse conceito é aplicado por meio dos sinais (`signals`) do Django, que desacoplam o salvamento de leituras, alertas e ordens de serviço das rotinas de análise e abertura de manutenção.

**Justificativa:** O registro de uma nova leitura de telemetria ou o salvamento de um alerta ativo dispara verificações analíticas e fluxos de abertura ou atualização de ordens de serviço. Separar essas reações por meio dos sinais do Django evita acoplar chamadas diretas entre os módulos de `telemetria`, `alertas`, `ativos` e `manutencao` em cada ponto de persistência.

**Classes participantes:** Infraestrutura de sinais do Django (`django.db.models.signals.post_save`, `pre_save` e decorador `@receiver`), modelos emissores (`Telemetria`, `Alerta` e `OrdemServico`) e funções receptoras registradas na inicialização (`ready()`): `checar_limites_telemetria` (`telemetria/signals.py`), `vincular_ordem_servico_ao_alerta` (`alertas/signals.py`) e `verificar_manutencao` (`ativos/signals.py`).

**Aplicação no NanaSmart:** O fluxo principal encadeia dois sinais `post_save`:
1. Ao salvar uma nova leitura de um sensor ativo (`Telemetria`), o sinal `post_save` aciona `checar_limites_telemetria`, que chama `sync_sensor_trend(instance.sensor_id)` (avaliando tendência persistente e se a projeção de violação está dentro da antecedência configurada em `antecedencia_os_minutos`) e `sync_limit_reading(instance)` (comparando o valor registrado com o limite operacional único `sensor.limite_alerta`, abrindo/atualizando um alerta crítico de origem `'limite'` ou normalizando-o após duas leituras normais consecutivas).
2. Ao salvar um `Alerta` ativo, o sinal `post_save` aciona `vincular_ordem_servico_ao_alerta`, que encaminha alertas de origem `'tendencia'` para `PrioridadeOSService.criar_por_tendencia(instance)` (abrindo inspeção preditiva quando `intervention_recommended` é verdadeiro) e os demais alertas para `PrioridadeOSService.criar_por_alerta(instance)` (criando ou reaproveitando uma ordem corretiva em aberto do mesmo sensor no caso de limite). O vínculo da ordem é persistido com `Alerta.objects.filter(...).update(ordem_servico=ordem)` para não disparar o sinal novamente. Adicionalmente, o receptor `pre_save` `verificar_manutencao` em `ativos/signals.py` verifica dinamicamente `is_gemini_available()` e preenche descrições vazias de `OrdemServico` via IA quando o recurso está habilitado.

**Localização no código:**
- `telemetria/signals.py:9–14` e `telemetria/apps.py:4–9` — Receptor `checar_limites_telemetria` e registro em `TelemetriaConfig.ready()`.
- `alertas/signals.py:6–22` e `alertas/apps.py:4–9` — Receptor `vincular_ordem_servico_ao_alerta` e registro em `AlertasConfig.ready()`.
- `ativos/signals.py:8–13` e `ativos/apps.py:4–9` — Receptor `verificar_manutencao` e registro em `AtivosConfig.ready()`.
- `telemetria/limit_service.py:18–89` — Verificação do limite operacional único (`25–26`) e criação/atualização do alerta (`74–88`).
- `telemetria/trend_analysis.py:216–218` e `telemetria/predictive_service.py:18–67` — Critério de antecedência da O.S. e sincronização do alerta de tendência.
- `manutencao/services.py:77–118, 121–160` — `PrioridadeOSService.criar_por_alerta` e `criar_por_tendencia`.

**Como está no código:**

```python
# telemetria/signals.py:9-14
@receiver(post_save, sender=Telemetria)
def checar_limites_telemetria(sender, instance, created, raw=False, **kwargs):
    if raw or not created or not instance.sensor.ativo:
        return
    sync_sensor_trend(instance.sensor_id)
    sync_limit_reading(instance)
```

```python
# alertas/signals.py:6-22
@receiver(post_save, sender=Alerta)
def vincular_ordem_servico_ao_alerta(sender, instance, created, raw=False, **kwargs):
    """
    Encaminha ocorrências ativas ao serviço, sem encerrar ordens na recuperação.
    """
    # Processa somente alertas ativos, ignorando carregamentos brutos (fixtures).
    if raw or instance.status != 'ativo':
        return

    if instance.origem == 'tendencia':
        ordem = PrioridadeOSService.criar_por_tendencia(instance)
    else:
        ordem = PrioridadeOSService.criar_por_alerta(instance)
    if ordem and instance.ordem_servico_id != ordem.pk:
        # Evita disparar novamente este sinal apenas para registrar o vínculo.
        Alerta.objects.filter(pk=instance.pk).update(ordem_servico=ordem)
        instance.ordem_servico_id = ordem.pk
```

---

### C.3.3. Strategy

O padrão Strategy permite definir uma família de regras ou algoritmos equivalentes, encapsulando cada variação em uma classe separada sob uma interface comum para que possam ser selecionadas e trocadas de forma transparente. No NanaSmart, o padrão é utilizado para encapsular as políticas de autorização por perfil de usuário e método HTTP nos endpoints da API.

**Justificativa:** Os endpoints da plataforma possuem regras distintas de acesso conforme o perfil do usuário (`admin`, `gestor`, `tecnico` ou `operador`) e o método HTTP solicitado (`GET`, `HEAD`, `OPTIONS`, `POST`, `PATCH`, `DELETE`). Isolar cada regra em uma estratégia própria sob um contrato único evita a repetição de blocos condicionais nas classes de permissão do Django REST Framework (DRF) e facilita a manutenção e a validação de novas políticas.

**Classes participantes:** `BasePermissionPolicy` (contrato abstrato com `can_access`), as estratégias concretas `GestorPolicy`, `TecnicoPolicy`, `GestorOrReadOnlyPolicy` e `AuthenticatedNoDeleteForTecnicoPolicy`, a fábrica/registro `PermissionPolicyFactory` (`accounts/permission_policies.py`), e as classes de permissão do DRF que atuam como contexto consumidor: `IsGestor`, `IsTecnico`, `IsGestorOrReadOnly` e `IsAuthenticatedNoDeleteForTecnico` (`accounts/permissions.py`).

**Aplicação no NanaSmart:** Cada classe de permissão do DRF obtém a estratégia correspondente pelo nome via `PermissionPolicyFactory.create(...)` e delega a decisão ao método comum `policy.can_access(request.user, request.method)`. No módulo de critérios de criticidade A, B e C (`CriteriosCriticidadeViewSet`, `ativos/views.py`), utiliza-se `IsGestorOrReadOnly`, que aplica `GestorOrReadOnlyPolicy`: usuários com perfil `tecnico`, `gestor` ou `admin` podem consultar os critérios por métodos seguros (`SAFE_METHODS`), enquanto apenas `gestor`, `admin` ou superusuários podem publicar novas revisões (`POST`), bloqueando operadores. De modo análogo, `IsGestor` (`GestorPolicy`) protege o gerenciamento de usuários e o ajuste de prioridade de ordens de serviço, e `IsAuthenticatedNoDeleteForTecnico` (`AuthenticatedNoDeleteForTecnicoPolicy`) protege os recursos de telemetria e histórico de manutenção.

**Localização no código:**
- `accounts/permission_policies.py:3–61` — Constante `SAFE_METHODS`, contrato `BasePermissionPolicy` e estratégias concretas `GestorPolicy`, `TecnicoPolicy`, `GestorOrReadOnlyPolicy` e `AuthenticatedNoDeleteForTecnicoPolicy`.
- `accounts/permission_policies.py:64–85` — `PermissionPolicyFactory` com registro validado (`isinstance(..., BasePermissionPolicy)`).
- `accounts/permissions.py:25–30, 51–72` — Permissões do DRF (`IsGestor`, `IsTecnico`, `IsGestorOrReadOnly` e `IsAuthenticatedNoDeleteForTecnico`) delegando a `policy.can_access(...)`.
- `ativos/views.py:49, 79–81` — `TipoEquipamentoViewSet` e `CriteriosCriticidadeViewSet` configurando `permission_classes = [IsGestorOrReadOnly]`.
- `accounts/views.py:30`, `manutencao/views.py:133, 141, 198`, `telemetria/views.py:28, 69, 98, 124` — Demais endpoints utilizando as permissões baseadas nas estratégias.

**Como está no código:**

```python
# accounts/permission_policies.py:32-45
class GestorOrReadOnlyPolicy(BasePermissionPolicy):
    """Permite leitura aos perfis operacionais e escrita apenas a gestores/admins."""

    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        if not user or not getattr(user, 'is_authenticated', False):
            return False

        if user.tipo_usuario not in ('admin', 'gestor', 'tecnico'):
            return False

        if method in SAFE_METHODS:
            return True

        return user.tipo_usuario in ['gestor', 'admin'] or getattr(user, 'is_superuser', False)
```

```python
# accounts/permissions.py:59-64
class IsGestorOrReadOnly(permissions.BasePermission):
    """Gestores e admins escrevem; técnicos consultam; operadores sem acesso."""

    def has_permission(self, request, view):
        policy = PermissionPolicyFactory.create('gestor_or_readonly')
        return policy.can_access(request.user, request.method)
```
