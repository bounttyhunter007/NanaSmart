"""Escopo compartilhado entre atendimento e acompanhamento de ordens."""
from django.db.models import Q

from .models import OrdemServico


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
