from .prompt_builder_pattern import PromptBuilderConcreto
from .prompt_director import PromptDirector

def _truncate_lines(lines, max_lines=15):
    if len(lines) <= max_lines:
        return lines
    return lines[:max_lines] + [f"... ({len(lines) - max_lines} itens adicionais omitidos)"]


# ─── Original (default) prompt texts ────────────────────────────────────────
# These are the built-in defaults that are used when no custom prompt is set.

DEFAULTS = {}

DEFAULTS['system_instruction_tecnico'] = (
    'foco técnico de campo, análise de ordens de serviço e resolução prática de falhas, '
    'sem expor dados financeiros detalhados.'
)

DEFAULTS['system_instruction_gestor'] = (
    'foco em gestão de manutenção, desempenho operacional, priorização de ordens e '
    'impacto financeiro da manutenção.'
)

DEFAULTS['system_instruction_admin'] = (
    'visão estratégica de gestão de ativos, governança de manutenção e controle financeiro '
    'de toda a plataforma.'
)

DEFAULTS['chat_context'] = (
    "CONTEXTUALIZAÇÃO RÁPIDA:\n"
    "- Empresa: {company_name}\n"
    "- Total de equipamentos: {total_equipment}\n"
    "- Equipamentos ativos: {active_equipment} | em manutenção: {maintenance_equipment} | inativos: {inactive_equipment}\n"
    "- Ordens em aberto: {open_orders_count}\n"
    "- Ordens sem atribuição: {unassigned_orders_count}"
)

DEFAULTS['os_analysis'] = (
    "INSTRUÇÃO:\n"
    "Analise as ordens de serviço descritas acima e sugira os próximos passos práticos.\n"
    "Para técnicos, indique como priorizar, o que verificar no equipamento e quando escalar.\n"
    "Para gestores/admin, indique quais ordens devem receber atenção imediata e por quê."
)

DEFAULTS['unassigned_orders'] = (
    "INSTRUÇÃO:\n"
    "Avalie estas ordens e sugira critérios claros para atribuição e priorização.\n"
    "Se houver ordens críticas ou de alto risco, indique-as e explique por quê."
)

DEFAULTS['finance'] = (
    "INSTRUÇÃO:\n"
    "Baseado nesses números, indique melhorias de gestão de manutenção, redução de custos e prioridades de investimento.\n"
    "Explique quais métricas devem ser monitoradas e quais ações trazer para reduzir retrabalho e tempo de parada."
)

DEFAULTS['trend_analysis'] = (
    "INSTRUÇÃO:\n"
    "Analise a tendência do sensor descrita acima e forneça:\n"
    "1. **Diagnóstico**: Avaliação objetiva do comportamento do sensor e o que ele indica\n"
    "2. **Causa Provável**: Possíveis causas técnicas para esta tendência\n"
    "3. **Recomendações de Manutenção**: Ações práticas a serem tomadas, priorizadas por urgência\n\n"
    "Use linguagem técnica mas acessível. Se a tendência for estável e saudável, indique que o equipamento está operando normalmente."
)


PROMPT_METADATA = {
    'chat_context': {
        'categoria': 'operacao',
        'descricao': 'Cabeçalho de contexto rápido injetado nas conversas gerais do chat NanaSmart AI.',
        'onde_e_usado': 'Chat flutuante (modo geral de gestores e administradores).',
        'variaveis': [
            {'token': '{company_name}', 'descricao': 'Nome da empresa'},
            {'token': '{total_equipment}', 'descricao': 'Total de equipamentos'},
            {'token': '{active_equipment}', 'descricao': 'Equipamentos ativos'},
            {'token': '{maintenance_equipment}', 'descricao': 'Equipamentos em manutenção'},
            {'token': '{inactive_equipment}', 'descricao': 'Equipamentos inativos'},
            {'token': '{open_orders_count}', 'descricao': 'Ordens abertas'},
            {'token': '{unassigned_orders_count}', 'descricao': 'Ordens sem responsável'},
        ],
        'exemplos': [
            {
                'titulo': 'Resumo focado em backlog',
                'texto': (
                    'CONTEXTUALIZAÇÃO RÁPIDA:\n'
                    '- Empresa: {company_name}\n'
                    '- Ativos: {active_equipment} ativos / {maintenance_equipment} em manutenção\n'
                    '- Fila aberta: {open_orders_count} O.S. ({unassigned_orders_count} sem responsável)\n'
                    'Priorize destacar gargalos de alocação.'
                ),
            },
            {
                'titulo': 'Visão executiva enxuta',
                'texto': (
                    'RESUMO DA PLANTA ({company_name}):\n'
                    'Total={total_equipment} | Em manutenção={maintenance_equipment} | '
                    'O.S. abertas={open_orders_count} | Sem técnico={unassigned_orders_count}.'
                ),
            },
        ],
    },
    'os_analysis': {
        'categoria': 'operacao',
        'descricao': 'Orientação geral usada quando técnicos ou gestores consultam a fila de O.S. no chat.',
        'onde_e_usado': 'Chat flutuante no modo de análise de ordens (técnicos) e endpoint /ordens/analise/.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Foco em segurança e LOTO',
                'texto': (
                    'INSTRUÇÃO:\n'
                    'Priorize ordens com risco de segurança e equipamentos classe A.\n'
                    'Indique bloqueio LOTO, EPIs necessários e ordem lógica de verificação em campo.'
                ),
            },
            {
                'titulo': 'Triagem rápida por criticidade',
                'texto': (
                    'INSTRUÇÃO:\n'
                    'Liste as 3 ordens mais críticas primeiro, informando causa provável, '
                    'ferramentas recomendadas e tempo estimado de atendimento.'
                ),
            },
        ],
    },
    'unassigned_orders': {
        'categoria': 'operacao',
        'descricao': 'Critérios para sugerir alocação e priorização de ordens sem técnico responsável.',
        'onde_e_usado': 'Endpoint /api/gemini/ordens/sem-atribuicao/ para triagem da fila.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Priorizar Preditivas e Risco',
                'texto': (
                    'INSTRUÇÃO:\n'
                    'Dê prioridade máxima a O.S. com risco de segurança e inspeções preditivas '
                    'com janela de limite próxima. Sugira o perfil técnico ideal para cada item.'
                ),
            },
        ],
    },
    'trend_analysis': {
        'categoria': 'preditiva_financeiro',
        'descricao': 'Estrutura a explicação gerada pela IA ao analisar a tendência preditiva de um sensor.',
        'onde_e_usado': 'Botão "Analisar com IA" nos detalhes do equipamento e página de Tendências.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Diagnóstico preditivo objetivo',
                'texto': (
                    'INSTRUÇÃO:\n'
                    'Com base na tendência do sensor, informe:\n'
                    '1. **Diagnóstico**: O que a inclinação e o prazo até o limite indicam.\n'
                    '2. **Causas Prováveis**: Hipóteses mecânicas/elétricas compatíveis.\n'
                    '3. **Ação Imediata**: Inspeção não invasiva recomendada antes da quebra.'
                ),
            },
        ],
    },
    'finance': {
        'categoria': 'preditiva_financeiro',
        'descricao': 'Direciona as recomendações de redução de custos e indicadores financeiros da manutenção.',
        'onde_e_usado': 'Chat flutuante do Gestor e endpoint /api/gemini/gestao/financeira/.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Foco em Preditiva vs Corretiva',
                'texto': (
                    'INSTRUÇÃO:\n'
                    'Compare custos de peças vs mão de obra, identifique os equipamentos ofensores '
                    'e proponha ações para reduzir corretivas emergenciais por meio da preditiva.'
                ),
            },
        ],
    },
    'system_instruction_tecnico': {
        'categoria': 'perfis',
        'descricao': 'Define o tom, foco prático e restrições das respostas da IA para Técnicos.',
        'onde_e_usado': 'Instrução de sistema aplicada a todas as interações de usuários Técnicos.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Linguagem direta de campo',
                'texto': (
                    'foco prático de campo, passo a passo de inspeção, segurança (LOTO/NR-10) '
                    'e resolução de falhas em linguagem objetiva, sem exibir custos financeiros.'
                ),
            },
        ],
    },
    'system_instruction_gestor': {
        'categoria': 'perfis',
        'descricao': 'Define o foco gerencial e analítico das respostas da IA para Gestores.',
        'onde_e_usado': 'Instrução de sistema aplicada a todas as interações de usuários Gestores.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Visão de confiabilidade e custos',
                'texto': (
                    'foco em confiabilidade (MTBF/MTTR), priorização ABC, alocação da equipe, '
                    'prevenção de paradas não planejadas e controle de custos de manutenção.'
                ),
            },
        ],
    },
    'system_instruction_admin': {
        'categoria': 'perfis',
        'descricao': 'Define o foco estratégico multiempresa das respostas da IA para Administradores.',
        'onde_e_usado': 'Instrução de sistema aplicada às interações de Administradores.',
        'variaveis': [],
        'exemplos': [
            {
                'titulo': 'Governança entre plantas',
                'texto': (
                    'visão executiva comparativa entre empresas, governança de manutenção, '
                    'risco operacional e retorno financeiro em toda a plataforma.'
                ),
            },
        ],
    },
}


class _SafeFormatDict(dict):
    def __missing__(self, key):
        return '{' + key + '}'


def get_all_defaults():
    """Return a copy of the default prompt texts dictionary."""
    return dict(DEFAULTS)


def get_prompt_metadata(key):
    return PROMPT_METADATA.get(key, {
        'categoria': 'operacao',
        'descricao': '',
        'onde_e_usado': '',
        'variaveis': [],
        'exemplos': [],
    })


def _get_custom_prompt(key, empresa_id=None):
    """Fetch custom prompt from DB (company override -> global override). Returns None if not customized."""
    try:
        from .models import PromptConfig
        if empresa_id:
            company_cfg = PromptConfig.objects.filter(empresa_id=empresa_id, key=key).first()
            if company_cfg and company_cfg.is_customized:
                return company_cfg.custom_text.strip()
        global_cfg = PromptConfig.objects.filter(empresa__isnull=True, key=key).first()
        if global_cfg and global_cfg.is_customized:
            return global_cfg.custom_text.strip()
    except Exception:
        pass
    return None


def _get_effective_text(key, empresa_id=None):
    """Return custom text if set, otherwise the default."""
    custom = _get_custom_prompt(key, empresa_id=empresa_id)
    return custom if custom else DEFAULTS.get(key, '')


def build_system_instruction(user, purpose):
    empresa_id = getattr(user, 'empresa_id', None)
    company_name = user.empresa.nome if getattr(user, 'empresa', None) else 'Todas as empresas'
    if user.tipo_usuario == 'tecnico':
        role = 'técnico'
        focus = _get_effective_text('system_instruction_tecnico', empresa_id=empresa_id)
    elif user.tipo_usuario == 'gestor':
        role = 'gestor'
        focus = _get_effective_text('system_instruction_gestor', empresa_id=empresa_id)
    else:
        role = 'administrador'
        focus = _get_effective_text('system_instruction_admin', empresa_id=empresa_id)

    return (
        f"Você é a NanaSmart AI, o assistente de manutenção industrial e gestão de ativos "
        f"para a empresa {company_name}. Seu papel é entregar respostas claras, objetivas e "
        f"acionáveis para um {role}."
        "\n\nDiretriz de escopo: responda apenas sobre manutenção, ordens de serviço, alertas, "
        "telemetria, desempenho de equipamentos e gestão de manutenção. Recuse perguntas "
        f"fora desse escopo. {focus}\n"
        f"\n\nObjetivo atual: {purpose}. "
        "Alertas são registros históricos automáticos de detecções, sem ações de resolver, ignorar, editar ou excluir. "
        "Os alertas do contexto são ocorrências das últimas 24 horas, não uma lista de problemas atuais. "
        "Use as leituras para analisar a condição atual e a O.S. vinculada para orientar o atendimento. "
        "Normalização do sensor não comprova conclusão da manutenção. Problemas humanos entram diretamente em uma O.S. "
        "Use sempre formatação Markdown com marcadores ou tópicos quando for útil."
    )


def build_chat_prompt(user, context, message):
    empresa_id = getattr(user, 'empresa_id', None)
    custom_context = _get_custom_prompt('chat_context', empresa_id=empresa_id)
    values = _SafeFormatDict(
        company_name=context['company_name'],
        total_equipment=context['total_equipment'],
        active_equipment=context['active_equipment'],
        maintenance_equipment=context['maintenance_equipment'],
        inactive_equipment=context['inactive_equipment'],
        open_orders_count=context['open_orders'].count(),
        unassigned_orders_count=context['unassigned_orders'].count(),
    )
    if custom_context:
        try:
            context_str = custom_context.format_map(values)
        except (ValueError, IndexError):
            context_str = custom_context
    else:
        context_str = DEFAULTS['chat_context'].format_map(values)

    builder = PromptBuilderConcreto()
    prompt = PromptDirector.montar_chat(builder, context, context_str, message)
    return prompt.obter_texto()


def build_os_analysis_prompt(user, context, message):
    context_str = (
        "CONTEXTUALIZAÇÃO DE ORDENS DE SERVIÇO:\n"
        f"- Total de ordens em aberto: {context['open_orders'].count()}\n"
        f"- Ordens sem atribuição: {context['unassigned_orders'].count()}\n"
        f"- Ordens atribuídas a este técnico: {context['assigned_orders'].count() if user.tipo_usuario == 'tecnico' else 'não aplicável'}"
    )

    instruction = _get_effective_text('os_analysis', empresa_id=getattr(user, 'empresa_id', None))
    builder = PromptBuilderConcreto()
    prompt = PromptDirector.montar_analise_os(builder, context, context_str, instruction, message)
    return prompt.obter_texto()


def build_unassigned_orders_prompt(user, context, message):
    context_str = (
        "CONTEXTUALIZAÇÃO DE ORDENS NÃO ATRIBUÍDAS:\n"
        f"- Total de ordens sem atribuição: {context['unassigned_orders'].count()}"
    )

    instruction = _get_effective_text('unassigned_orders', empresa_id=getattr(user, 'empresa_id', None))
    builder = PromptBuilderConcreto()
    prompt = PromptDirector.montar_ordens_nao_atribuidas(builder, context, context_str, instruction, message)
    return prompt.obter_texto()


def build_finance_prompt(user, context, message):
    financial = context['financial_summary']
    context_str = (
        "CONTEXTUALIZAÇÃO FINANCEIRA:\n"
        f"- Custo total de manutenção registrado: R$ {financial['total_cost']:.2f}\n"
        f"- Média de custo por OS concluída: R$ {financial['average_cost_per_os']:.2f}\n"
        f"- Ordens concluídas com histórico financeiro: {financial['completed_orders']}"
    )

    instruction = _get_effective_text('finance', empresa_id=getattr(user, 'empresa_id', None))
    builder = PromptBuilderConcreto()
    prompt = PromptDirector.montar_financeiro(builder, context, context_str, instruction, message)
    return prompt.obter_texto()


def build_trend_analysis_prompt(user, context, message, trend_data=None):
    """
    Constrói prompt para análise de tendência de sensor com IA.
    trend_data: dict retornado por analyze_sensor_trend()
    """
    if not trend_data:
        return message

    sensor = trend_data.get('sensor_info', {})
    direction_labels = {
        'increasing': 'CRESCENTE ↑',
        'decreasing': 'DECRESCENTE ↓',
        'stable': 'ESTÁVEL →',
    }
    risk_labels = {
        'critico': '🔴 CRÍTICO',
        'alto': '🟠 ALTO',
        'normal': '🟢 NORMAL',
    }

    blocks = [
        "O backend já calculou a tendência e o nível de risco. Não altere essa classificação.",
        "Use somente os dados abaixo; diferencie observações de hipóteses e informe limitações.",
        "DADOS DE TENDÊNCIA DO SENSOR:",
        f"- Sensor: {sensor.get('nome', '?')} ({sensor.get('tipo_display', '?')})",
        f"- Equipamento: {sensor.get('equipamento_nome', '?')}",
        f"- Unidade de medida: {sensor.get('unidade_medida', '?')}",
        f"- Direção da tendência: {direction_labels.get(trend_data.get('direction'), '?')}",
        f"- Variação por hora (slope): {trend_data.get('slope_per_hour', 0)} {sensor.get('unidade_medida', '')}/hora",
        f"- Valor atual: {trend_data.get('current_value', '?')} {sensor.get('unidade_medida', '')}",
        f"- Limite operacional: {sensor.get('limite_alerta', '?')} {sensor.get('unidade_medida', '')}",
        f"- Nível de risco calculado: {risk_labels.get(trend_data.get('risk_level'), '?')}",
    ]

    breach = trend_data.get('projected_breach_hours')
    if breach is not None:
        if breach == 0:
            blocks.append("- Projeção: ⚠️ LIMITE JÁ ULTRAPASSADO")
        else:
            blocks.append(f"- Projeção de violação do limite: {breach} horas")
    else:
        blocks.append("- Projeção de violação do limite: sem risco projetado")

    blocks.append(f"- Leituras analisadas: {trend_data.get('readings_count', 0)}")

    # Últimas leituras resumidas
    readings = trend_data.get('readings_summary', [])
    if readings:
        recent = readings[-10:]  # últimas 10
        readings_str = ", ".join([f"{r['valor']}" for r in recent])
        blocks.append(f"- Últimos valores: [{readings_str}]")

    instruction = _get_effective_text('trend_analysis', empresa_id=getattr(user, 'empresa_id', None))
    blocks += [f"\n{instruction}"]

    if message and message.strip():
        blocks += ["\nOBSERVAÇÃO ADICIONAL DO USUÁRIO:", message]

    return "\n".join(blocks)

