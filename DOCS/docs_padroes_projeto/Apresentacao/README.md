# Apresentação dos padrões de projeto do NanaSmart

[Baixar a apresentação atual em PowerPoint](NanaSmart_Padroes_Visual_Codigo_v4.pptx)

A versão atual tem 12 slides e um roteiro sugerido de aproximadamente 4 minutos e 50 segundos. Cada padrão em uso apresenta primeiro as páginas, ações e funções da interface, seguido de um trecho do código do projeto. As notas incluem os caminhos entre a interface e o backend, além dos limites de cada classificação.

Os trechos de código são contínuos e foram extraídos dos arquivos atuais. Apenas a indentação externa comum foi removida para leitura. As cores destacam a sintaxe e não alteram o texto do código.

## Código apresentado

| Padrão | Arquivo e linhas do trecho |
| --- | --- |
| Builder | [gemini_api/prompt_director.py, 7–10](../../../gemini_api/prompt_director.py#L7) |
| Factory Method | [exportacao/utils/creators.py, 23–30](../../../exportacao/utils/creators.py#L23) |
| Singleton, recurso compartilhado do Python/Django | [manutencao/views.py, 20–23](../../../manutencao/views.py#L20) |
| Adapter | [gemini_api/adapters.py, 73–78](../../../gemini_api/adapters.py#L73) |
| Facade | [gemini_api/facades.py, 7–11](../../../gemini_api/facades.py#L7) |
| Composite, mecanismo do ORM | [manutencao/visibility.py, 13–16](../../../manutencao/visibility.py#L13) |
| Iterator, mecanismo do Django | [telemetria/trend_analysis.py, 45–51](../../../telemetria/trend_analysis.py#L45) |
| Observer | [telemetria/signals.py, 9–14](../../../telemetria/signals.py#L9) |
| Strategy | [accounts/permissions.py, 40–45](../../../accounts/permissions.py#L40) |
| Template Method | [gemini_api/views.py, 252–259](../../../gemini_api/views.py#L252) |

Abstract Factory e Decorator GoF continuam identificados como padrões sem implementação própria. Os códigos usados para explicar essa decisão são [exporter_factory.py, linha 20](../../../exportacao/utils/exporter_factory.py#L20) e [signals.py, linha 9](../../../telemetria/signals.py#L9).

## Material de apoio

- [Documento completo de verificação](../Verificacao_Padroes.html)
- [Ilustrações utilizadas](Imagens/Ilustracoes_Padroes.png)

As ilustrações são analogias visuais geradas por IA, não capturas das páginas do sistema. Os exemplos de código e os vínculos com a interface foram conferidos nos arquivos do projeto.

A versão v3 e os rascunhos anteriores (`NanaSmart_Padroes_Paginas_Funcoes_v3.pptx`, `NanaSmart_Padroes_Projeto_v4.pptx` e `NanaSmart_Padroes_Projeto_v5.pptx`) foram arquivados em [../../old/apresentacoes/](../../old/apresentacoes/). Os arquivos temporários de montagem e validação foram movidos para [../../old/ferramentas_build/nanamart-deck-build/](../../old/ferramentas_build/nanamart-deck-build/).
