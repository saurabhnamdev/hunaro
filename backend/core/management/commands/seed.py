from django.core.management.base import BaseCommand
from django.db import transaction

from core.models import Plan, PlatformSettings, ShopType, TemplateCategory, TemplateProduct


def read_catalog(path):
    """Parse catalog.txt into nested dictionaries."""
    shop_types, category, holder = [], None, None
    for number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        marker = line[0] if line[0] in "=>-" else ""
        parts = [part.strip() for part in line[len(marker):].split("|")]
        if len(parts) != (2 if marker == ">" else 3):
            raise ValueError(f"catalog.txt line {number}: wrong number of columns")
        if marker == "=":
            shop_types.append({"name": parts[0], "name_hi": parts[1], "icon": parts[2], "categories": []})
        elif marker == "-":
            holder["products"].append(parts)
        else:
            holder = {"name": parts[0], "name_hi": parts[1], "icon": parts[2] if marker == "" else "",
                      "products": [], "children": []}
            if marker == ">":
                category["children"].append(holder)
            else:
                category = holder
                shop_types[-1]["categories"].append(category)
    return shop_types


class Command(BaseCommand):
    help = "Add ready-made shop types, categories, products and plans to an empty system. Safe to run again."

    @transaction.atomic
    def handle(self, *args, **options):
        from django.conf import settings

        PlatformSettings.load()
        # Runs at every start, so only fill an empty list: the Super Admin may have renamed or deleted some.
        if not ShopType.objects.exists():
            for sort, data in enumerate(read_catalog(settings.BASE_DIR / "core/seed_data/catalog.txt")):
                shop_type = ShopType.objects.create(
                    name=data["name"], name_hi=data["name_hi"], icon=data["icon"], sort=sort
                )
                self._add(shop_type, data["categories"], None)
        if not Plan.objects.exists():
            Plan.objects.create(name="Free Trial", price=0, duration_days=30, sms_per_month=20,
                                description="Try everything for 30 days")
            Plan.objects.create(name="Monthly", price=199, duration_days=30, sms_per_month=200,
                                description="All features, pay every month")
            Plan.objects.create(name="Yearly", price=1999, duration_days=365, sms_per_month=300,
                                description="All features, best value")
        self.stdout.write(
            f"{ShopType.objects.count()} shop types, {TemplateCategory.objects.count()} categories, "
            f"{TemplateProduct.objects.count()} products"
        )

    def _add(self, shop_type, categories, parent):
        for sort, data in enumerate(categories):
            category = TemplateCategory.objects.create(
                shop_type=shop_type, parent=parent, name=data["name"], name_hi=data["name_hi"],
                icon=data["icon"], sort=sort,
            )
            TemplateProduct.objects.bulk_create(
                TemplateProduct(category=category, name=name, name_hi=name_hi, unit=unit, sort=index)
                for index, (name, name_hi, unit) in enumerate(data["products"])
            )
            self._add(shop_type, data["children"], category)
