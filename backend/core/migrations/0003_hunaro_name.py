from django.db import migrations, models


def rename(apps, schema_editor):
    """Only where the old default is still in use, so a name set by the Super Admin stays."""
    apps.get_model("core", "PlatformSettings").objects.filter(app_name="Dukaan Saathi").update(app_name="Hunaro")


class Migration(migrations.Migration):
    dependencies = [("core", "0002_review_fixes")]

    operations = [
        migrations.AlterField("platformsettings", "app_name", models.CharField(default="Hunaro", max_length=60)),
        migrations.RunPython(rename, migrations.RunPython.noop),
    ]
