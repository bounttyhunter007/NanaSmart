from django.urls import path
from .views import KpiDashboardView, DashboardSummaryView, EquipeDashboardView

urlpatterns = [
    path('kpis/', KpiDashboardView.as_view(), name='kpi-dashboard'),
    path('resumo/', DashboardSummaryView.as_view(), name='dashboard-summary'),
    path('equipe/', EquipeDashboardView.as_view(), name='team-dashboard'),
]
