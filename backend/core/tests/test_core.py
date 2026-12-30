from datetime import timedelta
from unittest import mock

from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import Plan, Shop, ShopType, Subscription, User
from store.tests.base import PASSWORD, ClearCacheMixin, ShopFixture, line


class AuthTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.a = ShopFixture()
        self.client = APIClient()

    def login(self, password=PASSWORD):
        return self.client.post("/api/auth/login", {"phone": self.a.phone, "password": password}, format="json")

    def test_sign_in_and_refresh(self):
        response = self.login()
        self.assertNotIn("refresh", response.data)
        cookie = response.cookies["shopapp_refresh"]
        self.assertTrue(cookie["httponly"] and cookie["secure"])
        self.assertEqual((cookie["samesite"], cookie["path"]), ("Strict", "/api/auth/"))
        refreshed = self.client.post("/api/auth/refresh", secure=True)
        self.assertEqual(refreshed.data["user"]["shop"]["name"], self.a.shop.name)
        self.client.post("/api/auth/logout")
        self.assertEqual(self.client.post("/api/auth/refresh").status_code, 401)

    def test_wrong_password_limit_is_per_number(self):
        for _ in range(10):
            self.assertEqual(self.login("wrong").status_code, 401)
        self.assertEqual(self.login().status_code, 429)
        # The owner, on another connection, is not locked out by somebody else's guesses.
        elsewhere = self.client.post(
            "/api/auth/login", {"phone": self.a.phone, "password": PASSWORD}, format="json", REMOTE_ADDR="10.9.8.7"
        )
        self.assertEqual(elsewhere.status_code, 200)
        self.assertEqual(self.client.post("/api/auth/login", [1], format="json").status_code, 400)
        other = ShopFixture()
        self.assertTrue(other.client)

    def test_changing_password_ends_other_sessions(self):
        other = self.a.sign_in()
        bad = self.a.client.post("/api/auth/password", {"current": "x", "new": "new-pass-551"}, format="json")
        self.assertEqual(bad.status_code, 400)
        weak = self.a.client.post("/api/auth/password", {"current": PASSWORD, "new": "12345678"}, format="json")
        self.assertIn("new", weak.data["fields"])
        good = self.a.client.post("/api/auth/password", {"current": PASSWORD, "new": "new-pass-551"}, format="json")
        self.assertEqual(good.status_code, 200)
        self.assertEqual(other.get("/api/shop/profile").status_code, 401)


class SeedTests(TestCase):
    def test_restart_keeps_the_admins_changes(self):
        call_command("seed", stdout=mock.Mock())
        ShopType.objects.filter(name="Grocery / Kirana").update(name="Kirana")
        ShopType.objects.get(name="Medical Store").delete()
        before = ShopType.objects.count()
        call_command("seed", stdout=mock.Mock())
        self.assertEqual(ShopType.objects.count(), before)


class AdminTests(ClearCacheMixin, TestCase):
    def setUp(self):
        super().setUp()
        call_command("seed", verbosity=0, stdout=mock.Mock())
        User.objects.create_superuser("9000000001", PASSWORD, name="Admin")
        self.client = APIClient()
        token = self.client.post("/api/auth/login", {"phone": "9000000001", "password": PASSWORD}, format="json")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.data['access']}")

    def post(self, path, data=None):
        return self.client.post(f"/api/admin/{path}", data or {}, format="json")

    def add_shop(self, **extra):
        return self.post("shops", {
            "name": "Gupta Kirana", "shop_type": ShopType.objects.get(name__startswith="Grocery").pk,
            "owner_name": "Mr Gupta", "owner_phone": "98111 22333", "plan": Plan.objects.get(name="Monthly").pk, **extra,
        })

    def test_new_shop_is_ready_to_use(self):
        response = self.add_shop()
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["status"], "active")
        owner = APIClient()
        login = owner.post(
            "/api/auth/login", {"phone": "9811122333", "password": response.data["password"]}, format="json"
        )
        owner.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
        pull = owner.get("/api/shop/sync/pull").data
        self.assertEqual(len(pull["categories"]), 18)
        self.assertTrue(any(c["parent"] for c in pull["categories"]))
        self.assertGreater(len(owner.get("/api/shop/catalog").data["products"]), 100)
        self.assertIn("owner_phone", self.add_shop().data["fields"])

    def test_switching_a_shop_off_ends_access_at_once(self):
        a = ShopFixture()
        off = self.post(f"shops/{a.shop.pk}/set-active", {"active": False})
        self.assertFalse(off.data["is_active"])
        blocked = a.client.get("/api/shop/sync/pull")
        self.assertEqual((blocked.status_code, blocked.data["code"]), (403, "shop_inactive"))
        login = APIClient().post("/api/auth/login", {"phone": a.phone, "password": PASSWORD}, format="json")
        self.assertEqual(login.data["code"], "shop_inactive")
        self.post(f"shops/{a.shop.pk}/set-active", {"active": True})
        self.assertEqual(a.client.get("/api/shop/sync/pull").status_code, 200)

    def test_reset_password(self):
        a = ShopFixture()
        new = self.post(f"shops/{a.shop.pk}/reset-password").data["password"]
        self.assertRegex(new, r"^\d{8}$")
        self.assertEqual(a.client.get("/api/shop/profile").status_code, 401)
        self.assertEqual(
            APIClient().post("/api/auth/login", {"phone": a.phone, "password": new}, format="json").status_code, 200
        )

    def test_renewal_starts_after_current_period(self):
        a = ShopFixture()
        plan = Plan.objects.get(name="Monthly")
        response = self.post("subscriptions", {"shop": str(a.shop.pk), "plan": plan.pk, "method": "upi"})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["starts_on"], str(a.subscription.ends_on + timedelta(days=1)))
        self.assertEqual(response.data["amount"], "199.00")
        cancelled = self.post(f"subscriptions/{response.data['id']}/cancel")
        self.assertTrue(cancelled.data["cancelled"])
        self.assertEqual(Subscription.objects.filter(cancelled=False).count(), 1)

    def test_shop_list_filters(self):
        a = ShopFixture()
        Subscription.objects.filter(shop=a.shop).update(ends_on=timezone.localdate() - timedelta(days=40))
        self.add_shop()
        get = lambda query: [s["name"] for s in self.client.get(f"/api/admin/shops?{query}").data["results"]]  # noqa: E731
        self.assertEqual(get("search=gupta"), ["Gupta Kirana"])
        self.assertEqual(get("plan=ended"), [a.shop.name])
        self.assertEqual(get("search=981112"), ["Gupta Kirana"])

    def test_dashboard(self):
        a = ShopFixture()
        a.do("sale.create", a.sale([line()], "45.00"))
        data = self.client.get("/api/admin/dashboard").data
        self.assertEqual((data["sales_today"]["total"], data["sales_today"]["bills"]), (45, 1))
        self.assertEqual(data["shops"]["selling_7_days"], 1)
        self.assertEqual(len(data["days"]), 30)
        detail = self.client.get(f"/api/admin/shops/{a.shop.pk}").data
        self.assertEqual((detail["sales_total"], detail["product_count"]), ("45.00", 0))

    def test_shop_types_and_categories(self):
        used = ShopType.objects.get(name__startswith="Grocery")
        self.add_shop()
        self.assertEqual(self.client.delete(f"/api/admin/shop-types/{used.pk}").status_code, 400)
        new = self.post("shop-types", {"name": "Bakery", "icon": "🍰"})
        self.assertEqual(new.status_code, 201, new.data)
        cat = self.post("categories", {"shop_type": new.data["id"], "name": "Cakes"})
        self.assertEqual(cat.status_code, 201, cat.data)
        again = self.post("categories", {"shop_type": new.data["id"], "name": "Cakes"})
        self.assertIn("already", again.data["message"])
        product = self.post("products", {"category": cat.data["id"], "name": "Plum Cake", "unit": "pcs"})
        self.assertEqual(product.status_code, 201, product.data)
        self.assertEqual(self.client.delete(f"/api/admin/shop-types/{new.data['id']}").status_code, 204)

    def test_settings_and_activity(self):
        too_long = self.client.patch("/api/admin/settings", {"grace_days": 9999999}, format="json")
        self.assertEqual(too_long.status_code, 400)
        self.client.patch("/api/admin/settings", {"app_name": "My App"}, format="json")
        self.assertEqual(APIClient().get("/api/info").data["name"], "My App")
        self.assertEqual(self.client.get("/api/admin/activity").data["results"][0]["action"], "Settings changed")

    def test_admin_cannot_use_shop_endpoints(self):
        self.assertEqual(self.client.get("/api/shop/sync/pull").status_code, 403)
        self.assertEqual(Shop.objects.count(), 0)
