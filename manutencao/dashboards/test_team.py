from datetime import timedelta

from django.utils import timezone
from rest_framework.test import APITestCase

from accounts.models import Empresa, Usuario
from ativos.models import Equipamento, EquipamentoLocalizacao
from manutencao.models import HistoricoManutencao, OrdemServico


class TeamDashboardTests(APITestCase):
    def setUp(self):
        self.company = Empresa.objects.create(nome='Empresa Alfa', cnpj='team-a', email='alfa@example.test')
        self.other_company = Empresa.objects.create(nome='Empresa Beta', cnpj='team-b', email='beta@example.test')

        self.admin = Usuario.objects.create_user(username='team-admin', tipo_usuario='admin')
        self.manager = Usuario.objects.create_user(
            username='team-manager', first_name='Carlos', last_name='Gestor',
            tipo_usuario='gestor', empresa=self.company, cargo='Gerente PCM',
        )
        self.tech1 = Usuario.objects.create_user(
            username='team-tech1', first_name='Ana', last_name='Silva',
            tipo_usuario='tecnico', empresa=self.company, cargo='Eletricista',
        )
        self.tech2 = Usuario.objects.create_user(
            username='team-tech2', first_name='Bruno', last_name='Lima',
            tipo_usuario='tecnico', empresa=self.company, cargo='Mecânico',
        )
        self.operator = Usuario.objects.create_user(
            username='team-op', tipo_usuario='operador', empresa=self.company,
        )
        self.foreign_tech = Usuario.objects.create_user(
            username='team-foreign', first_name='Diego', last_name='Beta',
            tipo_usuario='tecnico', empresa=self.other_company, cargo='Técnico',
        )

        self.eq1 = Equipamento.objects.create(nome='Compressor C1', numero_serie='team-1', empresa=self.company)
        Equipamento.objects.filter(pk=self.eq1.pk).update(criticidade='A')
        self.eq1.refresh_from_db()
        EquipamentoLocalizacao.objects.create(equipamento=self.eq1, setor='Utilidades')

        self.foreign_eq = Equipamento.objects.create(nome='Prensa P9', numero_serie='team-2', empresa=self.other_company)

        now = timezone.now()
        self.open_os = OrdemServico.objects.create(
            equipamento=self.eq1, titulo='Trocar rolamento', responsavel=self.tech1,
            status='pendente', descricao='Ruído no mancal.', risco_seguranca=True,
        )
        self.free_os = OrdemServico.objects.create(
            equipamento=self.eq1, titulo='Inspecionar correia', responsavel=None, status='aberta',
        )

        self.done_recent = OrdemServico.objects.create(
            equipamento=self.eq1, titulo='Calibrar sensor', responsavel=self.tech1,
            status='concluida',
            descricao='Desvio de leitura.\n\n--- Serviço realizado (28/11/2026) ---\nSensor recalibrado e testado.',
            data_abertura=now - timedelta(hours=4),
            data_conclusao=now - timedelta(hours=1),
        )
        HistoricoManutencao.objects.filter(ordem_servico=self.done_recent).update(
            custo_pecas=50, custo_mao_de_obra=100,
        )

        self.done_old = OrdemServico.objects.create(
            equipamento=self.eq1, titulo='Limpeza antiga', responsavel=self.tech2,
            status='concluida',
            descricao='Limpeza geral.',
            data_abertura=now - timedelta(days=45, hours=2),
            data_conclusao=now - timedelta(days=45),
        )

        OrdemServico.objects.create(
            equipamento=self.foreign_eq, titulo='O.S. de outra empresa',
            responsavel=self.foreign_tech, status='pendente',
        )

    def test_permissions_block_operator_and_technician(self):
        for user in (self.operator, self.tech1):
            self.client.force_authenticate(user)
            res = self.client.get('/api/dashboards/equipe/')
            self.assertEqual(res.status_code, 403)

    def test_manager_is_isolated_to_own_company_even_with_empresa_param(self):
        self.client.force_authenticate(self.manager)
        res = self.client.get('/api/dashboards/equipe/', {'empresa_id': self.other_company.pk, 'dias': 30})
        self.assertEqual(res.status_code, 200)
        data = res.data
        self.assertEqual(data['empresa_id'], self.company.pk)
        usernames = {c['username'] for c in data['colaboradores']}
        self.assertIn('team-tech1', usernames)
        self.assertIn('team-tech2', usernames)
        self.assertIn('team-manager', usernames)
        self.assertNotIn('team-op', usernames)
        self.assertNotIn('team-foreign', usernames)

        self.assertEqual(data['resumo']['sem_responsavel'], 1)
        self.assertEqual(data['resumo']['total_em_andamento'], 1)
        self.assertEqual(data['resumo']['total_concluidas'], 1)

        ana = next(c for c in data['colaboradores'] if c['username'] == 'team-tech1')
        self.assertEqual(ana['nome'], 'Ana Silva')
        self.assertEqual(ana['em_andamento_count'], 1)
        self.assertEqual(ana['concluidas_count'], 1)
        self.assertEqual(ana['concluidas_total'], 1)
        self.assertEqual(ana['ordens_em_andamento'][0]['id'], self.open_os.pk)
        self.assertEqual(ana['ordens_em_andamento'][0]['setor'], 'Utilidades')
        self.assertEqual(ana['ordens_concluidas'][0]['servico_realizado'], 'Sensor recalibrado e testado.')
        self.assertEqual(ana['ordens_concluidas'][0]['duracao_horas'], 3.0)
        self.assertEqual(ana['ordens_concluidas'][0]['custo_total'], 150.0)

        bruno = next(c for c in data['colaboradores'] if c['username'] == 'team-tech2')
        self.assertEqual(bruno['concluidas_count'], 0)
        self.assertEqual(bruno['concluidas_total'], 1)

    def test_admin_can_filter_by_company_or_view_all(self):
        self.client.force_authenticate(self.admin)
        all_res = self.client.get('/api/dashboards/equipe/')
        self.assertEqual(all_res.status_code, 200)
        self.assertIsNone(all_res.data['empresa_id'])
        usernames = {c['username'] for c in all_res.data['colaboradores']}
        self.assertIn('team-tech1', usernames)
        self.assertIn('team-foreign', usernames)

        filtered = self.client.get('/api/dashboards/equipe/', {'empresa_id': self.other_company.pk})
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(filtered.data['empresa_id'], self.other_company.pk)
        self.assertEqual([c['username'] for c in filtered.data['colaboradores']], ['team-foreign'])

    def test_dashboard_summary_includes_resumo_equipe_only_for_manager_or_scoped_admin(self):
        self.client.force_authenticate(self.manager)
        res = self.client.get('/api/dashboards/resumo/', {'incluir_desempenho': 'false'})
        self.assertEqual(res.status_code, 200)
        self.assertIn('resumo_equipe', res.data)
        self.assertTrue(len(res.data['resumo_equipe']) >= 2)
        self.assertEqual(res.data['resumo_equipe'][0]['id'], self.tech1.pk)

        self.client.force_authenticate(self.tech1)
        tech_res = self.client.get('/api/dashboards/resumo/', {'incluir_desempenho': 'false'})
        self.assertEqual(tech_res.status_code, 200)
        self.assertNotIn('resumo_equipe', tech_res.data)

        self.client.force_authenticate(self.admin)
        admin_global = self.client.get('/api/dashboards/resumo/', {'incluir_desempenho': 'false'})
        self.assertEqual(admin_global.status_code, 200)
        self.assertNotIn('resumo_equipe', admin_global.data)

    def test_invalid_params_return_400(self):
        self.client.force_authenticate(self.manager)
        self.assertEqual(self.client.get('/api/dashboards/equipe/', {'dias': -5}).status_code, 400)
        self.assertEqual(self.client.get('/api/dashboards/equipe/', {'empresa_id': 'abc'}).status_code, 400)
        unaffiliated = Usuario.objects.create_user(username='team-no-emp', tipo_usuario='gestor')
        self.client.force_authenticate(unaffiliated)
        self.assertEqual(self.client.get('/api/dashboards/equipe/').status_code, 400)
