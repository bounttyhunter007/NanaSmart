"""Read models for manager team visibility by collaborator."""
from datetime import timedelta

from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import serializers

from accounts.models import Usuario
from manutencao.models import OrdemServico
from manutencao.serializers import _split_service_report


_PRIORITY_ORDER = {'A': 0, 'B': 1, 'C': 2}


class TeamParams(serializers.Serializer):
    empresa_id = serializers.IntegerField(min_value=1, required=False)
    dias = serializers.IntegerField(min_value=1, required=False)


def _display_name(user: Usuario) -> str:
    full = (user.get_full_name() or '').strip()
    return full or user.username


def _equipment_sector(equipamento) -> str | None:
    try:
        loc = equipamento.localizacao
    except Exception:
        loc = None
    return loc.setor if loc and loc.setor else None


def _extract_service_report(ordem: OrdemServico) -> str:
    try:
        historico = ordem.historico
    except Exception:
        historico = None
    _, relato_embutido = _split_service_report(ordem.descricao)
    if relato_embutido:
        return relato_embutido
    if historico and historico.descricao_servico:
        _, relato_hist = _split_service_report(historico.descricao_servico)
        if relato_hist:
            return relato_hist
        return historico.descricao_servico.strip()
    return (ordem.descricao or '').strip()


def _order_cost_total(ordem: OrdemServico) -> float | None:
    try:
        historico = ordem.historico
    except Exception:
        historico = None
    if not historico:
        return None
    return float(historico.custo_total)


def build_team_dashboard_preview(empresa_id: int, now=None) -> list[dict]:
    """Resumo leve (até 5 colaboradores) para o dashboard do gestor."""
    if not empresa_id:
        return []
    now = now or timezone.now()
    cutoff_30d = now - timedelta(days=30)

    orders_company = OrdemServico.objects.filter(equipamento__empresa_id=empresa_id)
    collaborators = list(
        Usuario.objects.filter(
            Q(empresa_id=empresa_id, tipo_usuario__in=['tecnico', 'gestor', 'admin'])
            | Q(pk__in=orders_company.exclude(responsavel__isnull=True).values('responsavel_id'))
        ).distinct()
    )
    if not collaborators:
        return []

    counts = {
        row['responsavel_id']: row
        for row in orders_company.exclude(responsavel__isnull=True)
        .values('responsavel_id')
        .annotate(
            em_andamento=Count('pk', filter=Q(status__in=['aberta', 'pendente'])),
            concluidas_30d=Count(
                'pk',
                filter=Q(status='concluida')
                & (Q(data_conclusao__gte=cutoff_30d) | Q(data_conclusao__isnull=True, data_abertura__gte=cutoff_30d)),
            ),
        )
    }

    preview = []
    for user in collaborators:
        stat = counts.get(user.pk, {})
        preview.append({
            'id': user.pk,
            'nome': _display_name(user),
            'cargo': user.cargo or '',
            'tipo_usuario': user.tipo_usuario,
            'em_andamento': stat.get('em_andamento', 0),
            'concluidas_30d': stat.get('concluidas_30d', 0),
        })

    preview.sort(key=lambda item: (-item['em_andamento'], -item['concluidas_30d'], item['nome'].casefold()))
    return preview[:5]


def build_team_overview(request) -> dict:
    """Visão completa por colaborador para gestores e administradores."""
    params = TeamParams(data=request.query_params)
    params.is_valid(raise_exception=True)
    p = params.validated_data
    user = request.user
    now = timezone.now()

    if user.tipo_usuario != 'admin':
        if not user.empresa_id:
            raise serializers.ValidationError({'error': 'Usuário sem empresa vinculada.'})
        target_empresa_id = user.empresa_id
    else:
        target_empresa_id = p.get('empresa_id')

    orders_qs = OrdemServico.objects.select_related(
        'equipamento', 'equipamento__localizacao', 'responsavel', 'historico'
    )
    if target_empresa_id:
        orders_qs = orders_qs.filter(equipamento__empresa_id=target_empresa_id)

    assigned_user_ids = orders_qs.exclude(responsavel__isnull=True).values('responsavel_id')
    if target_empresa_id:
        users_qs = Usuario.objects.select_related('empresa').filter(
            Q(empresa_id=target_empresa_id, tipo_usuario__in=['tecnico', 'gestor', 'admin'])
            | Q(pk__in=assigned_user_ids)
        ).distinct()
    else:
        users_qs = Usuario.objects.select_related('empresa').filter(
            Q(tipo_usuario__in=['tecnico', 'gestor'])
            | Q(pk__in=assigned_user_ids)
        ).distinct()

    collaborators_map = {u.pk: u for u in users_qs}
    dias = p.get('dias')
    cutoff = (now - timedelta(days=dias)) if dias else None

    all_orders = list(orders_qs.exclude(responsavel__isnull=True))
    sem_responsavel = orders_qs.filter(status__in=['aberta', 'pendente'], responsavel__isnull=True).count()

    in_progress_by_user: dict[int, list[OrdemServico]] = {uid: [] for uid in collaborators_map}
    completed_all_by_user: dict[int, list[OrdemServico]] = {uid: [] for uid in collaborators_map}
    completed_period_by_user: dict[int, list[OrdemServico]] = {uid: [] for uid in collaborators_map}

    for ordem in all_orders:
        uid = ordem.responsavel_id
        if uid not in collaborators_map:
            continue
        if ordem.status in ('aberta', 'pendente'):
            in_progress_by_user[uid].append(ordem)
        elif ordem.status == 'concluida':
            completed_all_by_user[uid].append(ordem)
            ref_dt = ordem.data_conclusao or ordem.data_abertura
            if cutoff is None or (ref_dt and ref_dt >= cutoff):
                completed_period_by_user[uid].append(ordem)

    colaboradores = []
    for uid, member in collaborators_map.items():
        open_list = sorted(
            in_progress_by_user[uid],
            key=lambda o: (_PRIORITY_ORDER.get(o.prioridade, 3), o.data_abertura, o.pk),
        )
        done_all = completed_all_by_user[uid]
        done_period = sorted(
            completed_period_by_user[uid],
            key=lambda o: (o.data_conclusao or o.data_abertura, o.pk),
            reverse=True,
        )

        ultima_conclusao = None
        if done_all:
            latest = max(done_all, key=lambda o: (o.data_conclusao or o.data_abertura, o.pk))
            ultima_conclusao = latest.data_conclusao or latest.data_abertura

        foto_url = None
        if member.foto_perfil:
            try:
                foto_url = request.build_absolute_uri(member.foto_perfil.url)
            except Exception:
                foto_url = None

        ordens_em_andamento = [
            {
                'id': o.pk,
                'titulo': o.titulo,
                'equipamento_id': o.equipamento_id,
                'equipamento_nome': o.equipamento.nome,
                'setor': _equipment_sector(o.equipamento),
                'prioridade': o.prioridade,
                'tipo_os': o.tipo_os,
                'status': o.status,
                'risco_seguranca': o.risco_seguranca,
                'data_abertura': o.data_abertura,
            }
            for o in open_list
        ]

        ordens_concluidas = []
        for o in done_period[:50]:
            try:
                hist = o.historico
            except Exception:
                hist = None
            duracao = None
            if o.data_conclusao and o.data_abertura:
                duracao = max(0.0, round((o.data_conclusao - o.data_abertura).total_seconds() / 3600, 2))
            ordens_concluidas.append({
                'id': o.pk,
                'titulo': o.titulo,
                'equipamento_id': o.equipamento_id,
                'equipamento_nome': o.equipamento.nome,
                'setor': _equipment_sector(o.equipamento),
                'prioridade': o.prioridade,
                'tipo_os': o.tipo_os,
                'data_abertura': o.data_abertura,
                'data_conclusao': o.data_conclusao,
                'data_execucao': hist.data_execucao if hist else None,
                'duracao_horas': duracao,
                'servico_realizado': _extract_service_report(o),
                'custo_total': _order_cost_total(o),
            })

        colaboradores.append({
            'id': member.pk,
            'username': member.username,
            'nome': _display_name(member),
            'cargo': member.cargo or '',
            'tipo_usuario': member.tipo_usuario,
            'email': member.email or '',
            'telefone': member.telefone or '',
            'foto_perfil': foto_url,
            'empresa_id': member.empresa_id,
            'empresa_nome': member.empresa.nome if member.empresa_id else None,
            'em_andamento_count': len(open_list),
            'concluidas_count': len(done_period),
            'concluidas_total': len(done_all),
            'ultima_conclusao': ultima_conclusao,
            'ordens_em_andamento': ordens_em_andamento,
            'ordens_concluidas': ordens_concluidas,
        })

    colaboradores.sort(
        key=lambda c: (-c['em_andamento_count'], -c['concluidas_count'], c['nome'].casefold())
    )

    return {
        'atualizado_em': now,
        'dias': dias,
        'empresa_id': target_empresa_id,
        'resumo': {
            'total_colaboradores': len(colaboradores),
            'com_os_aberta': sum(1 for c in colaboradores if c['em_andamento_count'] > 0),
            'total_em_andamento': sum(c['em_andamento_count'] for c in colaboradores),
            'total_concluidas': sum(c['concluidas_count'] for c in colaboradores),
            'sem_responsavel': sem_responsavel,
        },
        'colaboradores': colaboradores,
    }
