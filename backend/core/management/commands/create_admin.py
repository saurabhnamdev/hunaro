import getpass
import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from core.models import User
from core.validators import normalize_phone


class Command(BaseCommand):
    help = "Create a Super Admin. Asks for a password, or reads ADMIN_PASSWORD."

    def add_arguments(self, parser):
        parser.add_argument("phone")
        parser.add_argument("name")

    def handle(self, *args, **options):
        password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Password: ")
        try:
            phone = normalize_phone(options["phone"])
            validate_password(password, User(phone=phone, name=options["name"]))
        except ValidationError as error:
            raise CommandError(" ".join(error.messages)) from error
        if User.objects.filter(phone=phone).exists():
            raise CommandError("An account with this mobile number already exists.")
        User.objects.create_superuser(phone, password, name=options["name"])
        self.stdout.write("Super Admin created.")
