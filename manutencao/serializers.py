import re
from rest_framework import serializers
from .models import OrdemServico, HistoricoManutencao, HistoricoPrioridadeOS
from accounts.validation import validate_company_resource
from ativos.serializers import CriteriosCriticidadeSerializer
from drf_spectacular.utils import extend_schema_field


_SERVICE_REPORT_SPLIT = re.compile(r'\n*---\s*Serviço realizado\s*\([^)]*\)\s*---\n*', re.IGNORECASE)


def _split_service_report(descricao: str | None) -> tuple[str, str]:
    texto = (descricao or '').strip()
    if not texto:
        return '', ''
    partes = _SERVICE_REPORT_SPLIT.split(texto, maxsplit=1)
    if len(partes) == 2:
        return partes[0].strip(), partes[1].strip()
    return texto, ''


class SensorOrigemOSSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    nome = serializers.CharField()
    tipo = serializers.CharField()
    tipo_display = serializers.CharField()
    unidade_medida = serializers.CharField(allow_blank=True)
    limite_alerta = serializers.FloatField(allow_null=True)
    ativo = serializers.BooleanField()


class DiagnosticoAberturaOSSerializer(serializers.Serializer):
    origem = serializers.CharField()
    origem_label = serializers.CharField()
    resumo = serializers.CharField(allow_blank=True)
    sensor_id = serializers.IntegerField(allow_null=True)
    sensor_nome = serializers.CharField(allow_null=True, allow_blank=True)
    sensor_tipo = serializers.CharField(allow_null=True, allow_blank=True)
    unidade_medida = serializers.CharField(allow_blank=True)
    valor_observado = serializers.FloatField(allow_null=True)
    limite_operacional = serializers.FloatField(allow_null=True)
    percentual_limite = serializers.FloatField(allow_null=True)
    ritmo_por_hora = serializers.FloatField(allow_null=True)
    direcao = serializers.CharField(allow_null=True, allow_blank=True)
    previsao_limite_em = serializers.CharField(allow_null=True, allow_blank=True)
    previsao_horas = serializers.FloatField(allow_null=True)
    nivel_inicial = serializers.CharField(allow_null=True, allow_blank=True)
    nivel_maximo = serializers.CharField(allow_null=True, allow_blank=True)
    normalizado_em = serializers.DateTimeField(allow_null=True)
    texto_limpo = serializers.CharField(allow_null=True, allow_blank=True)


class EncerramentoOSSerializer(serializers.Serializer):
    descricao_servico = serializers.CharField(allow_blank=True)
    data_execucao = serializers.DateField(allow_null=True)
    custo_pecas = serializers.DecimalField(max_digits=10, decimal_places=2, allow_null=True)
    custo_mao_de_obra = serializers.DecimalField(max_digits=10, decimal_places=2, allow_null=True)
    custo_total = serializers.DecimalField(max_digits=10, decimal_places=2, allow_null=True)


class OcorrenciaAlertaOSSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    tipo_alerta = serializers.CharField()
    origem = serializers.CharField()
    sensor_nome = serializers.CharField()
    data_alerta = serializers.DateTimeField()
    nivel_inicial = serializers.CharField(allow_null=True)
    nivel_maximo = serializers.CharField()
    descricao_inicial = serializers.CharField()
    historico_niveis = serializers.ListField(child=serializers.DictField())
    historico_incompleto = serializers.BooleanField()
    data_normalizacao = serializers.DateTimeField(allow_null=True)

class OrdemServicoOperadorSerializer(serializers.ModelSerializer):
    """Abertura manual de solicitação; o atendimento permanece com a manutenção."""

    class Meta:
        model = OrdemServico
        fields = ['id', 'equipamento', 'titulo', 'descricao', 'risco_seguranca',
                  'tipo_os', 'status', 'prioridade', 'data_abertura']
        read_only_fields = ['id', 'tipo_os', 'status', 'prioridade', 'data_abertura']

    def to_internal_value(self, data):
        permitidos = {'equipamento', 'titulo', 'descricao', 'risco_seguranca'}
        proibidos = set(data) - permitidos
        if proibidos:
            raise serializers.ValidationError({campo: 'Campo não permitido na abertura pelo operador.'
                                               for campo in sorted(proibidos)})
        return super().to_internal_value(data)

    def validate_equipamento(self, equipamento):
        user = self.context['request'].user
        if not user.empresa_id or equipamento.empresa_id != user.empresa_id:
            raise serializers.ValidationError('O equipamento deve pertencer à sua empresa.')
        return equipamento

    def create(self, validated_data):
        return super().create({**validated_data, 'tipo_os': 'corretiva',
                               'status': 'pendente', 'responsavel': None})


class OrdemServicoSerializer(serializers.ModelSerializer):
    equipamento_nome = serializers.CharField(source='equipamento.nome', read_only=True)
    equipamento_setor = serializers.SerializerMethodField()
    criticidade_atual = serializers.CharField(source='equipamento.criticidade', read_only=True, allow_null=True)
    responsavel_nome = serializers.SerializerMethodField()
    criterios_abertura = CriteriosCriticidadeSerializer(source='criterios_criticidade_na_abertura', read_only=True)
    sensor_origem_info = serializers.SerializerMethodField()
    diagnostico_abertura = serializers.SerializerMethodField()
    encerramento = serializers.SerializerMethodField()
    historico_alertas = serializers.SerializerMethodField()

    def get_equipamento_setor(self, obj) -> str | None:
        try:
            localizacao = obj.equipamento.localizacao
        except Exception:
            localizacao = None
        return localizacao.setor if localizacao and localizacao.setor else None

    def _resolve_primary_alert(self, obj):
        if obj.alerta_origem_id:
            return obj.alerta_origem
        relacionados = list(obj.alertas_relacionados.all())
        if not relacionados:
            return None
        relacionados.sort(key=lambda a: (a.data_alerta, a.pk))
        return relacionados[0]

    def _resolve_origin_sensor(self, obj, alerta=None):
        if obj.sensor_origem_id:
            return obj.sensor_origem
        if alerta and alerta.sensor_id:
            return alerta.sensor
        return None

    @extend_schema_field(SensorOrigemOSSerializer(allow_null=True))
    def get_sensor_origem_info(self, obj):
        alerta = self._resolve_primary_alert(obj)
        sensor = self._resolve_origin_sensor(obj, alerta)
        if not sensor:
            return None
        return SensorOrigemOSSerializer({
            'id': sensor.pk,
            'nome': sensor.nome,
            'tipo': sensor.tipo,
            'tipo_display': sensor.get_tipo_display(),
            'unidade_medida': sensor.unidade_medida or '',
            'limite_alerta': sensor.limite_alerta,
            'ativo': sensor.ativo,
        }).data

    @extend_schema_field(DiagnosticoAberturaOSSerializer)
    def get_diagnostico_abertura(self, obj):
        alerta = self._resolve_primary_alert(obj)
        sensor = self._resolve_origin_sensor(obj, alerta)
        ev = obj.evidencia_preditiva if isinstance(obj.evidencia_preditiva, dict) else {}
        sensor_id = sensor.pk if sensor else ev.get('sensor_id')
        sensor_nome = (sensor.nome if sensor else None) or ev.get('sensor_nome') or ''
        sensor_tipo = sensor.get_tipo_display() if sensor else ''
        unidade = (sensor.unidade_medida if sensor else None) or ev.get('unidade_medida') or ''

        if obj.tipo_os == 'preditiva' and ev.get('registrado_em'):
            analise = ev.get('analise') or {}
            valor = analise.get('current_value')
            limite = ev.get('limite_operacional')
            pct = (
                round((valor / limite) * 100, 1)
                if isinstance(valor, (int, float)) and isinstance(limite, (int, float)) and limite > 0
                else None
            )
            det = (alerta.dados_deteccao or {}) if alerta else {}
            payload = {
                'origem': 'preditiva',
                'origem_label': 'Tendência preditiva',
                'resumo': ev.get('resumo') or '',
                'sensor_id': ev.get('sensor_id') or sensor_id,
                'sensor_nome': ev.get('sensor_nome') or sensor_nome or None,
                'sensor_tipo': sensor_tipo or None,
                'unidade_medida': ev.get('unidade_medida') or unidade,
                'valor_observado': valor,
                'limite_operacional': limite,
                'percentual_limite': pct,
                'ritmo_por_hora': analise.get('slope_per_hour'),
                'direcao': analise.get('direction'),
                'previsao_limite_em': analise.get('projected_breach_at'),
                'previsao_horas': analise.get('projected_breach_hours'),
                'nivel_inicial': det.get('nivel') or ev.get('nivel'),
                'nivel_maximo': alerta.nivel if alerta else ev.get('nivel'),
                'normalizado_em': alerta.data_normalizacao if alerta else None,
                'texto_limpo': None,
            }
            return DiagnosticoAberturaOSSerializer(payload).data

        if alerta and alerta.origem == 'limite':
            det = alerta.dados_deteccao or {}
            analise_det = det.get('analise') or {}
            analise_cur = alerta.dados_analise or {}
            limite = (
                det.get('limite_operacional')
                if det.get('limite_operacional') is not None
                else analise_cur.get('limite_operacional')
            )
            if limite is None and sensor:
                limite = sensor.limite_alerta
            unidade_det = det.get('unidade_medida') or unidade
            nome_sensor = det.get('sensor_nome') or sensor_nome
            valor_deteccao = analise_det.get('ultimo_valor')
            if valor_deteccao is None and det.get('leituras'):
                valor_deteccao = det['leituras'][-1].get('valor')
            if analise_cur.get('nivel_atual') not in (None, 'normal') and analise_cur.get('ultimo_valor') is not None:
                valor = analise_cur.get('ultimo_valor')
            else:
                valor = valor_deteccao if valor_deteccao is not None else analise_cur.get('ultimo_valor')
            pct = (
                round((valor / limite) * 100, 1)
                if isinstance(valor, (int, float)) and isinstance(limite, (int, float)) and limite > 0
                else None
            )
            if isinstance(valor, (int, float)) and isinstance(limite, (int, float)) and limite > 0:
                resumo = (
                    f'Sensor {nome_sensor or "de monitoramento"} registrou '
                    f'{valor:g} {unidade_det} ({pct:g}% do limite de {limite:g} {unidade_det}).'
                ).strip()
            else:
                resumo = det.get('descricao') or alerta.descricao or ''
            payload = {
                'origem': 'limite',
                'origem_label': 'Alerta por limite operacional',
                'resumo': resumo,
                'sensor_id': det.get('sensor_id') or sensor_id,
                'sensor_nome': nome_sensor or None,
                'sensor_tipo': sensor_tipo or None,
                'unidade_medida': unidade_det,
                'valor_observado': valor,
                'limite_operacional': limite,
                'percentual_limite': pct,
                'ritmo_por_hora': None,
                'direcao': None,
                'previsao_limite_em': None,
                'previsao_horas': None,
                'nivel_inicial': det.get('nivel'),
                'nivel_maximo': alerta.nivel,
                'normalizado_em': alerta.data_normalizacao,
                'texto_limpo': None,
            }
            return DiagnosticoAberturaOSSerializer(payload).data

        problema_texto, _ = _split_service_report(obj.descricao)
        if obj.tipo_os == 'preventiva':
            origem_label = 'Manutenção preventiva'
        elif obj.tipo_os == 'preditiva':
            origem_label = 'Inspeção preditiva'
        elif alerta:
            origem_label = 'Ocorrência de alerta'
        else:
            origem_label = 'Solicitação manual'
        payload = {
            'origem': alerta.origem if alerta else 'manual',
            'origem_label': origem_label,
            'resumo': problema_texto,
            'sensor_id': sensor_id,
            'sensor_nome': sensor_nome or None,
            'sensor_tipo': sensor_tipo or None,
            'unidade_medida': unidade,
            'valor_observado': None,
            'limite_operacional': sensor.limite_alerta if sensor else None,
            'percentual_limite': None,
            'ritmo_por_hora': None,
            'direcao': None,
            'previsao_limite_em': None,
            'previsao_horas': None,
            'nivel_inicial': (alerta.dados_deteccao or {}).get('nivel') if alerta else None,
            'nivel_maximo': alerta.nivel if alerta else None,
            'normalizado_em': alerta.data_normalizacao if alerta else None,
            'texto_limpo': problema_texto,
        }
        return DiagnosticoAberturaOSSerializer(payload).data

    @extend_schema_field(EncerramentoOSSerializer(allow_null=True))
    def get_encerramento(self, obj):
        try:
            historico = obj.historico
        except Exception:
            historico = None
        _, relato_embutido = _split_service_report(obj.descricao)
        if not historico and obj.status != 'concluida' and not relato_embutido:
            return None
        descricao_servico = relato_embutido
        if not descricao_servico and historico:
            _, relato_hist = _split_service_report(historico.descricao_servico)
            descricao_servico = relato_hist or (historico.descricao_servico or '').strip()
        return EncerramentoOSSerializer({
            'descricao_servico': descricao_servico,
            'data_execucao': historico.data_execucao if historico else None,
            'custo_pecas': historico.custo_pecas if historico else None,
            'custo_mao_de_obra': historico.custo_mao_de_obra if historico else None,
            'custo_total': historico.custo_total if historico else None,
        }).data

    @extend_schema_field(OcorrenciaAlertaOSSerializer(many=True))
    def get_historico_alertas(self, obj):
        # A primeira relação é mantida também para vínculos antigos sem a FK.
        alertas = {alerta.pk: alerta for alerta in obj.alertas_relacionados.all()}
        if obj.alerta_origem_id:
            alertas.setdefault(obj.alerta_origem_id, obj.alerta_origem)
        resultado = []
        for alerta in sorted(alertas.values(), key=lambda a: (a.data_alerta, a.pk)):
            evidencia = alerta.dados_deteccao or {}
            niveis = alerta.historico_niveis or []
            inicial = evidencia.get('nivel')
            esperado = inicial
            completo = bool(inicial)
            for evento in niveis:
                completo = completo and evento['nivel_anterior'] == esperado
                esperado = evento['nivel']
            resultado.append({
                'id': alerta.pk, 'tipo_alerta': alerta.tipo_alerta, 'origem': alerta.origem,
                'sensor_nome': evidencia.get('sensor_nome') or (alerta.sensor.nome if alerta.sensor_id else ''),
                'data_alerta': alerta.data_alerta, 'nivel_inicial': inicial,
                'nivel_maximo': alerta.nivel, 'descricao_inicial': evidencia.get('descricao', ''),
                'historico_niveis': niveis,
                'historico_incompleto': not completo or esperado != alerta.nivel,
                'data_normalizacao': alerta.data_normalizacao,
            })
        return OcorrenciaAlertaOSSerializer(resultado, many=True).data

    def get_responsavel_nome(self, obj) -> str | None:
        return (obj.responsavel.get_full_name() or obj.responsavel.username) if obj.responsavel else None

    class Meta:
        model = OrdemServico
        fields = '__all__'
        
        # A magia da segurança Sênior acontece aqui:
        read_only_fields = [
            'data_abertura', 'data_conclusao', 'prioridade', 'prioridade_automatica',
            'prioridade_origem', 'prioridade_herdada_conhecida', 'criterios_criticidade_na_abertura',
            'justificativa_prioridade', 'criticidade_na_abertura',
            'justificativa_criticidade_na_abertura', 'prioridade_manual',
            'alerta_origem', 'sensor_origem', 'evidencia_preditiva',
        ]

    def validate(self, data):
        if 'prioridade' in self.initial_data:
            raise serializers.ValidationError({'prioridade': 'Utilize a ação de ajuste de prioridade, informando a justificativa.'})
        request = self.context.get('request')
        user = request.user if request and request.user.is_authenticated else None
        equipamento = data.get('equipamento', getattr(self.instance, 'equipamento', None))
        responsavel = data.get('responsavel', getattr(self.instance, 'responsavel', None))

        if responsavel and responsavel.tipo_usuario == 'operador':
            raise serializers.ValidationError({'responsavel': 'Operadores não podem ser responsáveis por ordens de serviço.'})

        if user and user.tipo_usuario != 'admin' and equipamento and equipamento.empresa_id != user.empresa_id:
            raise serializers.ValidationError({'equipamento': 'O equipamento deve pertencer à sua empresa.'})

        if responsavel and equipamento and responsavel.empresa_id != equipamento.empresa_id:
            if responsavel.tipo_usuario != 'admin':
                raise serializers.ValidationError({'responsavel': 'O responsável deve pertencer à empresa do equipamento.'})

        if user and user.tipo_usuario == 'tecnico':
            if responsavel and responsavel != user:
                raise serializers.ValidationError({
                    'responsavel': 'Técnicos só podem assumir ordens para si mesmos.'
                })

            if self.instance and self.instance.responsavel and self.instance.responsavel != user:
                raise serializers.ValidationError('Técnicos não podem editar ordens atribuídas a outro técnico.')

        if self.instance and self.instance.status in ('concluida', 'cancelada'):
            if data.get('status', self.instance.status) != self.instance.status:
                raise serializers.ValidationError({'status': 'Uma ordem concluída ou cancelada não pode mudar de status.'})

        if self.instance and equipamento.pk != self.instance.equipamento_id:
            raise serializers.ValidationError({'equipamento': 'O equipamento é fixo após abertura. Cancele a OS e abra outra para corrigir o vínculo.'})

        sensor = getattr(self.instance, 'sensor_origem', None)
        alerta = getattr(self.instance, 'alerta_origem', None)
        if equipamento and ((sensor and sensor.equipamento_id != equipamento.pk)
                            or (alerta and alerta.equipamento_id != equipamento.pk)):
            raise serializers.ValidationError({'equipamento': 'O equipamento deve corresponder à origem da ordem.'})

        return data

    def create(self, validated_data):
        request = self.context.get('request')
        if request and request.user.is_authenticated and request.user.tipo_usuario == 'tecnico':
            responsavel = validated_data.get('responsavel')
            if responsavel is None and validated_data.get('status') in ['andamento', 'concluida']:
                validated_data['responsavel'] = request.user
        ordem = super().create(validated_data)
        if request and request.user.is_authenticated:
            ordem.historico_prioridade.filter(origem='herdada').update(alterado_por=request.user)
        return ordem

    def update(self, instance, validated_data):
        request = self.context.get('request')
        if request and request.user.is_authenticated and request.user.tipo_usuario == 'tecnico':
            responsavel = validated_data.get('responsavel', instance.responsavel)
            if instance.responsavel is None and responsavel is None:
                validated_data['responsavel'] = request.user
            if validated_data.get('status') == 'concluida' and validated_data.get('responsavel') is None:
                validated_data['responsavel'] = request.user
        return super().update(instance, validated_data)

class AjustePrioridadeSerializer(serializers.Serializer):
    prioridade = serializers.ChoiceField(choices=OrdemServico.PRIORIDADE_CHOICES)
    justificativa = serializers.CharField(allow_blank=False)


class RestaurarPrioridadeSerializer(serializers.Serializer):
    justificativa = serializers.CharField(allow_blank=False)


class HistoricoPrioridadeOSSerializer(serializers.ModelSerializer):
    alterado_por_nome = serializers.CharField(source='alterado_por.username', read_only=True, default=None)

    class Meta:
        model = HistoricoPrioridadeOS
        fields = '__all__'


class HistoricoManutencaoSerializer(serializers.ModelSerializer):
    custo_total = serializers.ReadOnlyField()

    class Meta:
        model = HistoricoManutencao
        fields = '__all__'

    def validate(self, data):
        request = self.context.get('request')
        ordem = data.get(
            'ordem_servico',
            getattr(self.instance, 'ordem_servico', None),
        )
        if ordem:
            validate_company_resource(
                request.user if request else None,
                ordem.equipamento,
                'ordem_servico',
            )
        return data
