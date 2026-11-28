"""Telemetria ao vivo pelo fluxo real de ingestão, alertas e manutenção.

Execute --help para filtros e cenários. Não cria cadastros nem altera o esquema.
"""

import argparse
import logging
import math
import os
from pathlib import Path
import random
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'app.settings')

logger = logging.getLogger('simulador_realtime')


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
        formatter_class=argparse.ArgumentDefaultsHelpFormatter)
    parser.add_argument('--interval-min', type=float, default=3.0)
    parser.add_argument('--interval-max', type=float, default=7.0)
    parser.add_argument('--cycles', type=int, default=0, help='0 = contínuo')
    parser.add_argument('--seed', type=int)
    parser.add_argument('--sensor', type=int, nargs='+', help='IDs dos sensores')
    parser.add_argument('--equipamento', type=int, nargs='+', help='IDs dos equipamentos')
    parser.add_argument('--empresa', type=int, nargs='+', help='IDs das empresas')
    parser.add_argument('--cenario', choices=['normal', 'misto', 'alerta', 'critico',
                                              'recuperacao', 'escalada', 'tendencia', 'oscilacao'], default='misto',
                        help='Escalada repete normal -> alerta -> recuperação; critico é sinônimo de alerta')
    parser.add_argument('--fase-ciclos', type=int, default=60, help='Ciclos por fase da escalada')
    parser.add_argument('--variacao-max-pct', type=float, default=1.0,
                        help='Mudança máxima por leitura, em percentual do limite do sensor (0 a 5)')
    parser.add_argument('--taxa-hora-pct', type=float, default=15.0,
                        help='Ritmo médio de subida no cenário tendencia, em %% do limite por hora (0 a 200)')
    parser.add_argument('--chance-anomalia', type=float, default=0.002,
                        help='Probabilidade de iniciar um episódio por sensor/ciclo no cenário misto (0 a 1)')
    parser.add_argument('--max-falhas', type=int, default=5,
                        help='Encerra após este número de ciclos consecutivos com falha')
    parser.add_argument('--listar', action='store_true', help='Lista sensores elegíveis com IDs e limites e encerra')
    parser.add_argument('--dry-run', action='store_true', help='Consulta e simula sem gravar')
    parser.add_argument('--check', action='store_true', help='Verifica banco e seleção de sensores, sem simular nem gravar')
    parser.add_argument('--debug', action='store_true')
    args = parser.parse_args(argv)
    if any(not math.isfinite(v) or v <= 0 for v in (args.interval_min, args.interval_max)):
        parser.error('Os intervalos devem ser finitos e maiores que zero.')
    if args.interval_min > args.interval_max:
        parser.error('--interval-min não pode superar --interval-max.')
    if args.cycles < 0 or args.fase_ciclos < 1 or args.max_falhas < 1:
        parser.error('Ciclos devem ser >= 0; fase-ciclos e max-falhas devem ser >= 1.')
    if not math.isfinite(args.chance_anomalia) or not 0 <= args.chance_anomalia <= 1:
        parser.error('--chance-anomalia deve estar entre 0 e 1.')
    if not math.isfinite(args.variacao_max_pct) or not 0 < args.variacao_max_pct <= 5:
        parser.error('--variacao-max-pct deve ser maior que 0 e no máximo 5.')
    if not math.isfinite(args.taxa_hora_pct) or not 0 < args.taxa_hora_pct <= 200:
        parser.error('--taxa-hora-pct deve ser maior que 0 e no máximo 200.')
    if any(i <= 0 for ids in (args.sensor, args.equipamento, args.empresa) if ids for i in ids):
        parser.error('IDs devem ser positivos.')
    return args


def configurar_logging(debug=False):
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(logging.Formatter('%(asctime)s [%(levelname)s] %(message)s', '%H:%M:%S'))
        logger.addHandler(handler)
    logger.setLevel(logging.DEBUG if debug else logging.INFO)
    logger.propagate = False


def obter_sensores_ativos(sensor_ids=None, equipamento_ids=None, empresa_ids=None):
    from telemetria.models import Sensor
    qs = Sensor.objects.filter(ativo=True, equipamento__status='ativo', demonstracao__isnull=True).select_related(
        'equipamento', 'equipamento__empresa'
    )
    for campo, ids in [('pk', sensor_ids), ('equipamento_id', equipamento_ids),
                       ('equipamento__empresa_id', empresa_ids)]:
        if ids:
            qs = qs.filter(**{f'{campo}__in': ids})
    return qs.order_by('equipamento_id', 'pk')


def limites_sensor(sensor):
    """Retorna o limite operacional único configurado no sensor."""
    limite = sensor.limite_alerta
    if limite is None or not math.isfinite(limite) or limite <= 0:
        raise ValueError('limite operacional deve ser finito e positivo')
    return float(limite)


def carregar_ultimo_valor_por_sensor(sensores):
    from django.db.models import OuterRef, Subquery
    from telemetria.models import Sensor, Telemetria
    ultima = Telemetria.objects.filter(sensor_id=OuterRef('pk')).order_by('-timestamp', '-pk')
    return dict(Sensor.objects.filter(pk__in=[s.pk for s in sensores]).annotate(
        ultimo=Subquery(ultima.values('valor')[:1])).values_list('pk', 'ultimo'))


def inicializar_memoria_sensores(sensores, memoria_atual):
    novos = [s for s in sensores if s.pk not in memoria_atual]
    historico = carregar_ultimo_valor_por_sensor(novos) if novos else {}
    memoria = {}
    for sensor in sensores:
        valor = memoria_atual.get(sensor.pk, historico.get(sensor.pk))
        if valor is None or not math.isfinite(valor):
            valor = limites_sensor(sensor) * .55
        memoria[sensor.pk] = valor
    return memoria


def fase_cenario(cenario, ciclo, fase_ciclos):
    if cenario != 'escalada':
        return 'alerta' if cenario == 'critico' else cenario
    fases = ('normal', 'alerta', 'recuperacao')
    return fases[((ciclo - 1) // fase_ciclos) % len(fases)]


def gerar_valor_sensor(sensor, valor_anterior, rng=None, cenario='misto', chance_anomalia=.002,
                      estado=None, variacao_max_pct=1.0, delta_segundos=5.0, taxa_hora_pct=15.0):
    """Avança suavemente até um alvo persistente usando o limite único do sensor.

    O estado é uma proposta para a próxima leitura; rodar_ciclo só o confirma
    depois que a gravação e seus sinais terminarem com sucesso.
    """
    rng = rng or random
    estado = estado if estado is not None else {}
    limite = limites_sensor(sensor)
    if not math.isfinite(variacao_max_pct) or not 0 < variacao_max_pct <= 5:
        raise ValueError('Variação máxima deve ser maior que 0 e no máximo 5%.')
    if not math.isfinite(delta_segundos) or delta_segundos <= 0:
        raise ValueError('Tempo entre leituras deve ser finito e positivo.')
    if not math.isfinite(taxa_hora_pct) or not 0 < taxa_hora_pct <= 200:
        raise ValueError('Taxa por hora deve ser maior que 0 e no máximo 200%.')
    # Uma retomada após pausa longa não deve gerar um salto no valor.
    delta_segundos = min(delta_segundos, 60)
    if not math.isfinite(valor_anterior):
        valor_anterior = limite * .55
    if cenario == 'critico':
        cenario = 'alerta'
    if cenario == 'misto':
        if estado.get('evento_restante', 0) > 0:
            cenario = estado['evento']
            estado['evento_restante'] -= 1
        elif rng.random() < chance_anomalia:
            cenario = 'alerta'
            estado.update(evento=cenario, evento_restante=rng.randint(40, 90))
        else:
            cenario = 'normal'
    else:
        estado.pop('evento', None)
        estado.pop('evento_restante', None)
    faixas = {
        'normal': (limite * .45, limite * .78),
        'oscilacao': (limite * .45, limite * .80),
        'recuperacao': (limite * .50, limite * .75),
        'alerta': (limite * 1.02, limite * 1.15),
        'tendencia': (0, max(valor_anterior, limite * 1.15)),
    }
    minimo, maximo = faixas[cenario]
    margem = (maximo - minimo) * .05
    renovar = (estado.get('fase') != cenario or estado.get('limite') != limite
               or estado.get('restantes', 0) <= 0)
    if renovar:
        estado.update(fase=cenario, limite=limite, alvo=rng.uniform(minimo + margem, maximo - margem),
                      restantes=rng.randint(18, 36), ruido=0.0)
    estado['restantes'] -= 1
    if 'tempo' not in estado:
        estado['tempo'] = rng.uniform(0, math.tau)
    estado['tempo'] += delta_segundos / 40
    if cenario == 'oscilacao':
        estado['alvo'] = (minimo + maximo) / 2 + math.sin(estado['tempo']) * (maximo - minimo) * .4
    alvo = estado['alvo']
    resposta, ruido = {
        'temperatura': (.12, .003), 'umidade': (.08, .002),
        'pressao': (.20, .004), 'corrente': (.25, .005),
        'vibracao': (.30, .006),
    }.get(sensor.tipo, (.15, .004))
    estado['ruido'] = estado['ruido'] * .75 + rng.uniform(-1, 1) * limite * ruido * .25
    if cenario == 'tendencia':
        # Crescimento configurável (% do limite/hora); acompanha o tempo real,
        # em vez de acelerar o desgaste quando a coleta é mais frequente.
        passo = limite * (taxa_hora_pct / 100.0) * delta_segundos / 3600 * rng.uniform(.95, 1.05)
        estado['alvo'] = maximo
        proposta = min(maximo, valor_anterior + passo)
    else:
        resposta = 1 - (1 - resposta) ** (delta_segundos / 5)
        proposta = valor_anterior + (alvo - valor_anterior) * resposta + estado['ruido']
    max_passo = limite * variacao_max_pct / 100
    proposta = max(0, proposta)
    valor = valor_anterior + max(-max_passo, min(max_passo, proposta - valor_anterior))
    # A faixa define o ALVO. Leituras transitórias ficam entre o valor anterior
    # e esse alvo, e os alarmes só disparam quando a leitura atinge o limite único.
    return valor, limite, minimo, maximo


def rodar_ciclo(sensores, memoria_valores, dry_run=False, rng=None, cenario='misto', chance_anomalia=.002,
                memoria_dinamica=None, variacao_max_pct=1.0, delta_segundos=5.0, taxa_hora_pct=15.0):
    from django.db import DatabaseError, transaction
    from telemetria.models import Sensor, Telemetria
    criadas = simuladas = falhas = ignoradas = 0
    memoria_dinamica = memoria_dinamica if memoria_dinamica is not None else {}
    for sensor in sensores:
        proximo_estado = dict(memoria_dinamica.get(sensor.pk, {}))
        valor, limite, minimo, maximo = gerar_valor_sensor(
            sensor, memoria_valores[sensor.pk], rng, cenario, chance_anomalia,
            proximo_estado, variacao_max_pct, delta_segundos, taxa_hora_pct)
        if not dry_run:
            try:
                # Um sensor com erro não desfaz os demais. Save e sinais continuam
                # no fluxo oficial (bulk_create pularia os alertas e tendências).
                with transaction.atomic():
                    atual = Sensor.objects.select_for_update(of=('self', 'equipamento')).select_related('equipamento').get(
                        pk=sensor.pk, demonstracao__isnull=True)
                    if not atual.ativo or atual.equipamento.status != 'ativo':
                        ignoradas += 1
                        continue
                    if limites_sensor(atual) != limites_sensor(sensor):
                        ignoradas += 1
                        continue  # configuração mudou: atualizar no próximo ciclo
                    Telemetria.objects.create(sensor=atual, valor=valor)
                criadas += 1
            except Sensor.DoesNotExist:
                ignoradas += 1
                continue
            except DatabaseError:
                falhas += 1
                logger.exception('Falha na gravação do sensor %s; memória preservada.', sensor.pk)
                continue
        else:
            simuladas += 1
        memoria_valores[sensor.pk] = valor
        memoria_dinamica[sensor.pk] = proximo_estado
        pct = (valor / limite * 100.0) if limite else 0.0
        tag = 'ACIMA DO LIMITE' if valor >= limite else 'NORMAL'
        logger.debug(
            '%s | sensor=%s %s | %.6g %s (%.1f%% de %.6g) [%s] | fase=%s alvo=%.6g | faixa-alvo %.6g–%.6g',
            sensor.equipamento.nome, sensor.pk, sensor.nome, valor,
            sensor.unidade_medida, pct, limite, tag, proximo_estado['fase'], proximo_estado['alvo'], minimo, maximo,
        )
    return {'gravadas': criadas, 'simuladas': simuladas, 'falhas': falhas, 'ignoradas': ignoradas}


def verificar_banco():
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor
    executor = MigrationExecutor(connection)
    if executor.migration_plan(executor.loader.graph.leaf_nodes()):
        raise RuntimeError('Há migrações pendentes. Execute python manage.py migrate antes de simular.')
    logger.info('Banco: %s | %s | host=%s', connection.vendor, connection.settings_dict['NAME'],
                connection.settings_dict.get('HOST') or 'local')


def informar_selecao(sensores, args):
    """Resumo da seleção efetiva; explicita filtros sem correspondência."""
    logger.info('Seleção inicial: %s sensores elegíveis em %s equipamentos.',
                len(sensores), len({s.equipamento_id for s in sensores}))
    for nome, pedidos, encontrados in [
        ('sensor', args.sensor, {s.pk for s in sensores}),
        ('equipamento', args.equipamento, {s.equipamento_id for s in sensores}),
        ('empresa', args.empresa, {s.equipamento.empresa_id for s in sensores}),
    ]:
        ausentes = set(pedidos or []) - encontrados
        if ausentes:
            logger.warning('Filtro %s: IDs sem sensores elegíveis nesta seleção: %s', nome, sorted(ausentes))
    for sensor in sensores[:20]:
        logger.info('  sensor=%s equipamento=%s | %s | %s (%s)', sensor.pk, sensor.equipamento_id,
                    sensor.equipamento.nome, sensor.nome, sensor.unidade_medida)
    if len(sensores) > 20:
        logger.info('  ... e mais %s sensores.', len(sensores) - 20)
    if not sensores:
        logger.warning('A seleção exige sensor ativo, equipamento ativo e ausência de vínculo com demonstração guiada.')
    media = (args.interval_min + args.interval_max) / 2
    if args.cycles:
        logger.info('Duração estimada da execução: %.1f s, mais processamento.', max(0, args.cycles - 1) * media)
    if args.cenario == 'escalada':
        logger.info('Escalada completa: aproximadamente %.1f min; %.1f min/fase (normal -> alerta -> recuperação).',
                    3 * args.fase_ciclos * media / 60, args.fase_ciclos * media / 60)
    elif args.cenario == 'tendencia':
        logger.info('Tendência contínua: ritmo médio de %.1f%%/h até ultrapassar o limite.', args.taxa_hora_pct)
    elif args.cenario == 'misto':
        logger.info('Cenário misto é aleatório: não garante anomalia durante uma apresentação curta.')


def listar_sensores_elegiveis(sensores):
    if not sensores:
        print('Nenhum sensor elegível encontrado (exige sensor ativo, equipamento ativo e sem demonstração).')
        return 1
    print(f'Sensores elegíveis ({len(sensores)}):')
    for s in sensores:
        emp = getattr(s.equipamento, 'empresa', None)
        emp_label = f'Empresa {s.equipamento.empresa_id} ({emp.nome})' if emp else f'Empresa {s.equipamento.empresa_id}'
        print(
            f'  sensor={s.pk:<4} | eq={s.equipamento_id:<4} | {emp_label} | '
            f'{s.equipamento.nome} | {s.nome} [{s.get_tipo_display()}] | limite={s.limite_alerta:g} {s.unidade_medida}'
        )
    return 0


def run_simulator(args):
    from django.db import OperationalError, InterfaceError, close_old_connections, connections
    configurar_logging(args.debug)
    rng = random.Random(args.seed)
    espera = random.Random(args.seed)  # cadência não interfere na sequência dos valores
    memoria = {}
    dinamica = {}
    ultimo_inicio = None
    concluidos = consecutivas = total = simuladas = erros = 0
    teve_falha = False
    try:
        verificar_banco()
        logger.info('Iniciando cenário=%s dry_run=%s empresa=%s equipamento=%s sensor=%s',
                    args.cenario, args.dry_run, args.empresa, args.equipamento, args.sensor)
        logger.info('Cadência %.1f–%.1f s; mudança máxima %.2f%% do limite por leitura; fases com %s ciclos.',
                    args.interval_min, args.interval_max, args.variacao_max_pct, args.fase_ciclos)
        logger.info('Alertas preditivos seguem a quantidade e duração configuradas; cenários não encurtam essa espera.')
        while not args.cycles or concluidos < args.cycles:
            inicio = time.monotonic()
            falhou = False
            try:
                close_old_connections()
                sensores = list(obter_sensores_ativos(args.sensor, args.equipamento, args.empresa))
                if args.listar:
                    return listar_sensores_elegiveis(sensores)
                if concluidos == 0:
                    informar_selecao(sensores, args)
                validos = []
                for sensor in sensores:
                    try:
                        limites_sensor(sensor)
                    except ValueError as exc:
                        logger.error('Sensor %s ignorado: %s', sensor.pk, exc)
                        falhou = True
                    else:
                        validos.append(sensor)
                if args.check:
                    logger.info('Verificação concluída; nenhum dado foi alterado.')
                    return 0 if validos and not falhou else 1
                if args.cycles and not validos:
                    logger.error('Execução finita sem sensores elegíveis; revise filtros, ativação e limites.')
                    return 1
                memoria = inicializar_memoria_sensores(validos, memoria)
                dinamica = {sensor.pk: dinamica[sensor.pk] for sensor in validos if sensor.pk in dinamica}
                fase = fase_cenario(args.cenario, concluidos + 1, args.fase_ciclos)
                delta = inicio - ultimo_inicio if ultimo_inicio is not None else (args.interval_min + args.interval_max) / 2
                resumo = rodar_ciclo(validos, memoria, args.dry_run, rng, fase, args.chance_anomalia,
                                    dinamica, args.variacao_max_pct, max(delta, .001), args.taxa_hora_pct)
                ultimo_inicio = inicio
                falhou |= resumo['falhas'] > 0
                total += resumo['gravadas']
                simuladas += resumo['simuladas']
                erros += resumo['falhas']
                logger.info('Ciclo %s | fase=%s sensores=%s | %s', concluidos + 1, fase, len(validos), resumo)
                if not sensores:
                    logger.warning('Nenhum sensor ativo corresponde aos filtros; aguardando cadastros/ativação.')
            except (OperationalError, InterfaceError):
                logger.exception('Banco indisponível; nova tentativa no próximo ciclo.')
                connections.close_all()
                falhou = True
                erros += 1
            concluidos += 1
            teve_falha |= falhou
            consecutivas = consecutivas + 1 if falhou else 0
            if consecutivas >= args.max_falhas:
                logger.error('Limite de %s ciclos consecutivos com falha atingido.', args.max_falhas)
                return 1
            if args.cycles and concluidos >= args.cycles:
                break
            time.sleep(max(0, espera.uniform(args.interval_min, args.interval_max) - (time.monotonic() - inicio)))
        return 1 if teve_falha or not (total + simuladas) else 0
    except KeyboardInterrupt:
        logger.info('Interrompido pelo operador.')
        return 130
    except Exception:
        logger.exception('Simulação encerrada por erro.')
        return 1
    finally:
        connections.close_all()
        logger.info('Finalizado: %s ciclos, %s leituras gravadas, %s simuladas, %s erros de banco.',
                    concluidos, total, simuladas, erros)


def main(argv=None):
    args = parse_args(argv)  # --help e argumentos inválidos não precisam do Django/banco
    import django
    django.setup()
    return run_simulator(args)


if __name__ == '__main__':
    sys.exit(main())
