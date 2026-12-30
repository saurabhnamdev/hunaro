from django.db import migrations

from core.tenancy import rls_reverse_sql, rls_sql

TABLES = [
    "store_shopstate", "store_device", "store_category", "store_product", "store_customer",
    "store_sale", "store_saleitem", "store_stockmovement", "store_syncop", "store_smsmessage",
]


class Migration(migrations.Migration):
    dependencies = [("store", "0001_initial")]
    operations = [migrations.RunSQL(rls_sql(t), rls_reverse_sql(t)) for t in TABLES]
