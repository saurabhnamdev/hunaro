"""Tells PostgreSQL which shop the current transaction may see.

Tenant tables have forced row-level security. Without one of these calls a
query on them returns nothing. Settings are transaction-local, so they can
never leak to the next request on a pooled connection.
"""
from contextlib import contextmanager

from django.db import connection, transaction


def _set(shop_id, bypass):
    if not connection.in_atomic_block:
        raise RuntimeError("Tenant scope must be set inside a transaction.")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('app.shop_id', %s, true), set_config('app.bypass_rls', %s, true)",
            [str(shop_id) if shop_id else "", "on" if bypass else "off"],
        )


def set_tenant(shop_id):
    """Limit the current transaction to one shop."""
    _set(shop_id, False)


def set_bypass():
    """Let the current transaction see all shops (Super Admin, token lookup)."""
    _set(None, True)


@contextmanager
def tenant_transaction(shop_id):
    with transaction.atomic():
        set_tenant(shop_id)
        yield


@contextmanager
def bypass_transaction():
    with transaction.atomic():
        set_bypass()
        yield


def rls_sql(table):
    """SQL enabling isolation on a table with a shop_id column."""
    condition = (
        "current_setting('app.bypass_rls', true) = 'on' "
        "OR shop_id::text = NULLIF(current_setting('app.shop_id', true), '')"
    )
    return (
        f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;"
        f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY;"
        f"CREATE POLICY tenant_isolation ON {table} USING ({condition}) WITH CHECK ({condition});"
    )


def rls_reverse_sql(table):
    return (
        f"DROP POLICY tenant_isolation ON {table};"
        f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY;"
        f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY;"
    )
