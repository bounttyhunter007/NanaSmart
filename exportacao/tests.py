import warnings
from io import BytesIO
from unittest import TestCase

from openpyxl import load_workbook

from .utils import ExportadorFactory
from .utils.creators import CriadorExportadorPDF
from .utils.csv_exporter import ExportadorCSV
from .utils.excel_exporter import ExportadorExcel
from .utils.pdf_exporter import ExportadorPDF


class ExportadorExcelTests(TestCase):
    def test_long_title_is_truncated_to_valid_sheet_name(self):
        titulo = 'Dashboard — KPIs por Equipamento'

        with warnings.catch_warnings(record=True) as caught_warnings:
            warnings.simplefilter('always')
            response = ExportadorExcel().exportar('dashboard', titulo, [], [])

        workbook = load_workbook(BytesIO(response.content))

        self.assertEqual(workbook.active.title, titulo[:31])
        self.assertEqual(caught_warnings, [])


class ExportadorFactoryTests(TestCase):
    def test_factory_creates_expected_exporters_and_normalizes_format(self):
        self.assertIsInstance(ExportadorFactory.criar('csv'), ExportadorCSV)
        self.assertIsInstance(ExportadorFactory.criar('excel'), ExportadorExcel)
        self.assertIsInstance(ExportadorFactory.criar('pdf'), ExportadorPDF)
        self.assertIsInstance(ExportadorFactory.criar(' PDF '), ExportadorPDF)

    def test_factory_rejects_unsupported_format_and_invalid_creator(self):
        with self.assertRaises(ValueError):
            ExportadorFactory.criar('xml')
        with self.assertRaises(TypeError):
            ExportadorFactory.registrar('invalido', object)

    def test_creator_exportar_delegates_to_factory_method(self):
        response = CriadorExportadorPDF().exportar('relatorio', 'Relatório', ['Col'], [['Val']])
        self.assertEqual(response['Content-Type'], 'application/pdf')
