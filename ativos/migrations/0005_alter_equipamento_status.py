from django.db import migrations, models


def convert_maintenance_equipments(apps, schema_editor):
    Equipamento = apps.get_model('ativos', 'Equipamento')
    Equipamento.objects.filter(status='manutencao').update(status='ativo')


class Migration(migrations.Migration):

    dependencies = [
        ('ativos', '0004_delete_planomanutencao'),
    ]

    operations = [
        migrations.RunPython(convert_maintenance_equipments, migrations.RunPython.noop),
        migrations.AlterField(
            model_name='equipamento',
            name='status',
            field=models.CharField(
                choices=[('ativo', 'Ativo'), ('inativo', 'Inativo')],
                default='ativo',
                max_length=20,
            ),
        ),
    ]
