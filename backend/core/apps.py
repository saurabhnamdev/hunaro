from django.apps import AppConfig
from django.core.checks import Critical, Tags, register
from django.db import connection


class CoreConfig(AppConfig):
    name = "core"
    default_auto_field = "django.db.models.BigAutoField"


@register(Tags.database)
def database_role_is_restricted(app_configs, databases=None, **kwargs):
    """Row-level security is silently ignored for superusers, so refuse to run as one."""
    if not databases:
        return []
    with connection.cursor() as cursor:
        cursor.execute("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")
        unrestricted = cursor.fetchone()[0]
    if not unrestricted:
        return []
    return [Critical("DATABASE_URL uses a role that skips row-level security. Use the shopapp role.", id="core.E001")]
