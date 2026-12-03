from abc import ABC, abstractmethod

SAFE_METHODS = ('GET', 'HEAD', 'OPTIONS')


class BasePermissionPolicy(ABC):
    """Contrato base para políticas de acesso por perfil."""

    @abstractmethod
    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        raise NotImplementedError


class GestorPolicy(BasePermissionPolicy):
    """Restringe a ação a usuários com perfil de gestor, administrador ou superusuário."""

    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        if not user or not getattr(user, 'is_authenticated', False):
            return False
        return user.tipo_usuario in ['gestor', 'admin'] or getattr(user, 'is_superuser', False)


class TecnicoPolicy(BasePermissionPolicy):
    """Permite acesso exclusivamente a usuários autenticados com perfil técnico."""

    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        if not user or not getattr(user, 'is_authenticated', False):
            return False
        return user.tipo_usuario == 'tecnico'


class GestorOrReadOnlyPolicy(BasePermissionPolicy):
    """Permite leitura aos perfis operacionais e escrita apenas a gestores/admins."""

    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        if not user or not getattr(user, 'is_authenticated', False):
            return False

        if user.tipo_usuario not in ('admin', 'gestor', 'tecnico'):
            return False

        if method in SAFE_METHODS:
            return True

        return user.tipo_usuario in ['gestor', 'admin'] or getattr(user, 'is_superuser', False)


class AuthenticatedNoDeleteForTecnicoPolicy(BasePermissionPolicy):
    """Permite leitura a perfis operacionais e restringe escrita/exclusão a gestores/admins."""

    def can_access(self, user, method: str, obj=None, request=None) -> bool:
        if not user or not getattr(user, 'is_authenticated', False):
            return False

        if user.tipo_usuario not in ('admin', 'gestor', 'tecnico'):
            return False

        if method in SAFE_METHODS:
            return True

        return user.tipo_usuario in ['gestor', 'admin'] or getattr(user, 'is_superuser', False)


class PermissionPolicyFactory:
    """Fábrica simples para centralizar políticas por perfil de usuário."""

    _policies = {
        'gestor': GestorPolicy(),
        'tecnico': TecnicoPolicy(),
        'gestor_or_readonly': GestorOrReadOnlyPolicy(),
        'authenticated_no_delete_for_tecnico': AuthenticatedNoDeleteForTecnicoPolicy(),
    }

    @classmethod
    def create(cls, policy_name: str):
        try:
            return cls._policies[policy_name]
        except KeyError as exc:
            raise ValueError(f"Política de permissão não registrada: {policy_name}") from exc

    @classmethod
    def register(cls, policy_name: str, policy: BasePermissionPolicy):
        if not isinstance(policy, BasePermissionPolicy):
            raise TypeError("A política registrada deve herdar de BasePermissionPolicy.")
        cls._policies[policy_name] = policy
