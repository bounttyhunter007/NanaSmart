from django.db.models.signals import pre_save
from django.dispatch import receiver

from gemini_api.cliente import get_media_quebras_equipamentos, is_gemini_available
from manutencao.models import OrdemServico


@receiver(pre_save, sender=OrdemServico)
def verificar_manutencao(sender, instance, raw=False, **kwargs):
    if raw or instance.descricao:
        return
    if is_gemini_available():
        instance.descricao = get_media_quebras_equipamentos(instance.equipamento.nome)
