import math

from rest_framework import serializers
from django.core.exceptions import ValidationError as DjangoValidationError
from .models import Sensor, Telemetria, TrendConfig
from accounts.validation import validate_equipment_resource, validate_sensor_resource

class SensorSerializer(serializers.ModelSerializer):
    equipamento_nome = serializers.CharField(source='equipamento.nome', read_only=True)
    class Meta:
        model = Sensor
        fields = '__all__'

    def validate(self, data):
        request = self.context.get('request')
        equipamento = data.get('equipamento', getattr(self.instance, 'equipamento', None))
        validate_equipment_resource(
            request.user if request else None,
            equipamento,
        )

        limite = data.get('limite_alerta', getattr(self.instance, 'limite_alerta', None))
        if limite is None or not math.isfinite(limite) or limite <= 0:
            raise serializers.ValidationError({'limite_alerta': 'Informe um limite numérico maior que zero.'})

        return data

class TelemetriaSerializer(serializers.ModelSerializer):
    sensor_nome = serializers.CharField(source='sensor.nome', read_only=True)
    equipamento_nome = serializers.CharField(source='sensor.equipamento.nome', read_only=True)
    unidade_medida = serializers.CharField(source='sensor.unidade_medida', read_only=True)
    class Meta:
        model = Telemetria
        fields = '__all__'

    def validate_valor(self, value):
        if not math.isfinite(value):
            raise serializers.ValidationError('Informe uma leitura numérica finita.')
        return value

    def validate(self, data):
        request = self.context.get('request')
        sensor = data.get('sensor', getattr(self.instance, 'sensor', None))
        validate_sensor_resource(request.user if request else None, sensor)
        return data


class TrendConfigSerializer(serializers.ModelSerializer):
    sensor_nome = serializers.CharField(source='sensor.nome', read_only=True, default=None)
    equipamento_nome = serializers.CharField(source='sensor.equipamento.nome', read_only=True, default=None)

    class Meta:
        model = TrendConfig
        fields = '__all__'

    def validate(self, data):
        request = self.context.get('request')
        user = request.user if request and request.user.is_authenticated else None
        sensor = data.get('sensor', getattr(self.instance, 'sensor', None))
        if user and user.tipo_usuario != 'admin' and sensor is None:
            raise serializers.ValidationError({
                'sensor': 'Somente administradores podem alterar a configuração global.'
            })
        validate_sensor_resource(user, sensor)
        fields = ('periodo_horas', 'num_leituras', 'minimo_leituras', 'duracao_minima_minutos',
                  'persistencia_minima', 'r2_minimo', 'direcao_alerta', 'sensibilidade', 'ativo',
                  'antecedencia_os_minutos')
        candidate = TrendConfig(**{
            field: data.get(field, getattr(self.instance, field, TrendConfig._meta.get_field(field).default))
            for field in fields
        })
        try:
            candidate.clean()
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.message_dict) from exc
        return data
