from django.urls import include, path
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.routers import SimpleRouter
from rest_framework.views import APIView

from . import admin_api, auth_views
from .models import PlatformSettings


class AppInfoView(APIView):
    """Name and support number for the sign-in page."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        platform = PlatformSettings.load()
        return Response({"name": platform.app_name, "support_phone": platform.support_phone})


router = SimpleRouter(trailing_slash=False)
router.register("shops", admin_api.ShopViewSet, basename="shop")
router.register("shop-types", admin_api.ShopTypeViewSet)
router.register("categories", admin_api.TemplateCategoryViewSet, basename="template-category")
router.register("products", admin_api.TemplateProductViewSet, basename="template-product")
router.register("plans", admin_api.PlanViewSet)
router.register("subscriptions", admin_api.SubscriptionViewSet, basename="subscription")
router.register("activity", admin_api.ActivityViewSet)

urlpatterns = [
    path("info", AppInfoView.as_view()),
    path("auth/login", auth_views.LoginView.as_view()),
    path("auth/refresh", auth_views.RefreshView.as_view()),
    path("auth/logout", auth_views.LogoutView.as_view()),
    path("auth/password", auth_views.ChangePasswordView.as_view()),
    path("admin/dashboard", admin_api.DashboardView.as_view()),
    path("admin/settings", admin_api.SettingsView.as_view()),
    path("admin/", include(router.urls)),
]
