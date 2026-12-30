from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from core.models import Plan, Shop, ShopType, Subscription, User
from core.tenancy import set_bypass
from store.sync import copy_template_categories

SHOPS = [
    ("Gupta Kirana Store", "Grocery / Kirana", "Ramesh Gupta", "9811100001", "Pune"),
    ("City Medical", "Medical Store", "Asha Patil", "9811100002", "Nashik"),
    ("New Fashion", "Clothing", "Imran Khan", "9811100003", "Bhopal"),
]
PASSWORD = "demo-shop-2026"  # noqa: S105 - refused outside development


class Command(BaseCommand):
    help = "Create demo accounts for local development only."

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError("Demo accounts have a public password, so they are only for development.")
        call_command("seed")
        set_bypass()
        if not User.objects.filter(phone="9800000000").exists():
            User.objects.create_superuser("9800000000", PASSWORD, name="Demo Admin")
        for name, type_name, owner, phone, city in SHOPS:
            if User.objects.filter(phone=phone).exists():
                continue
            shop = Shop.objects.create(name=name, shop_type=ShopType.objects.get(name=type_name), phone=phone, city=city)
            User.objects.create_user(phone, PASSWORD, name=owner, role="owner", shop=shop)
            copy_template_categories(shop)
            Subscription.start(shop, Plan.objects.get(name="Yearly"))
        self.stdout.write(f"Super Admin 9800000000, shops 9811100001 to 9811100003. Password: {PASSWORD}")
