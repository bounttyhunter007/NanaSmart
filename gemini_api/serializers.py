from rest_framework import serializers

from .models import PromptConfig
from .prompt_builder import get_prompt_metadata


class PromptAnaliseOSSerializer(serializers.Serializer):
    empresa = serializers.IntegerField(read_only=True)
    custom_text = serializers.CharField(allow_blank=True, max_length=12000)
    original_text = serializers.CharField(read_only=True)
    effective_text = serializers.CharField(read_only=True)
    is_customized = serializers.BooleanField(read_only=True)
    updated_at = serializers.DateTimeField(read_only=True, allow_null=True)


class GeminiHistoryItemSerializer(serializers.Serializer):
    role = serializers.ChoiceField(choices=['user', 'model'], default='user')
    text = serializers.CharField()


class GeminiMessageSerializer(serializers.Serializer):
    message = serializers.CharField(required=True, allow_blank=False)
    history = serializers.ListField(
        child=GeminiHistoryItemSerializer(),
        required=False,
        default=list,
    )


class GeminiResponseSerializer(serializers.Serializer):
    response = serializers.CharField()
    model_used = serializers.CharField(required=False, allow_null=True)


class OrderAnalysisResponseSerializer(GeminiResponseSerializer):
    analysis = serializers.DictField(required=False, allow_null=True)
    schema_version = serializers.CharField(required=False, allow_null=True)


class PromptConfigSerializer(serializers.ModelSerializer):
    is_customized = serializers.BooleanField(read_only=True)
    effective_text = serializers.CharField(read_only=True)
    key_display = serializers.CharField(source='get_key_display', read_only=True)
    categoria = serializers.SerializerMethodField()
    descricao = serializers.SerializerMethodField()
    onde_e_usado = serializers.SerializerMethodField()
    variaveis = serializers.SerializerMethodField()
    exemplos = serializers.SerializerMethodField()

    def get_categoria(self, obj) -> str:
        return get_prompt_metadata(obj.key)['categoria']

    def get_descricao(self, obj) -> str:
        return get_prompt_metadata(obj.key)['descricao']

    def get_onde_e_usado(self, obj) -> str:
        return get_prompt_metadata(obj.key)['onde_e_usado']

    def get_variaveis(self, obj) -> list[dict]:
        return get_prompt_metadata(obj.key)['variaveis']

    def get_exemplos(self, obj) -> list[dict]:
        return get_prompt_metadata(obj.key)['exemplos']

    class Meta:
        model = PromptConfig
        fields = [
            'id', 'empresa', 'key', 'key_display', 'label',
            'custom_text', 'original_text',
            'is_customized', 'effective_text',
            'categoria', 'descricao', 'onde_e_usado', 'variaveis', 'exemplos',
            'updated_at',
        ]
        read_only_fields = ['id', 'empresa', 'key', 'original_text', 'updated_at']
