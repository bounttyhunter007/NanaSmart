from django.db.models.signals import pre_save
from django.dispatch import receiver
import os
from dotenv import load_dotenv
from gemini_api.cliente import get_media_quebras_equipamentos
from manutencao.models import OrdemServico


load_dotenv()
api_key = os.getenv("GEMINI_API_KEY")

@receiver(pre_save, sender=OrdemServico)
def verificar_manutencao(sender, instance, **kwargs):
    if not instance.descricao:
        if api_key and api_key != "CHAVEAQKUI" and len(api_key.strip()) > 0:
            texto = get_media_quebras_equipamentos(instance.equipamento.nome)
            instance.descricao = texto
            
            
