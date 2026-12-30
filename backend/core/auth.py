from rest_framework.exceptions import AuthenticationFailed, PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication

from .models import User
from .tenancy import set_bypass, set_tenant


def check_account(user):
    if not user.is_active:
        raise PermissionDenied("This account is switched off.", code="account_inactive")
    if user.role == User.Role.OWNER and not user.shop.is_active:
        raise PermissionDenied(
            "This shop is switched off. Please contact support.", code="shop_inactive"
        )


class TenantJWTAuthentication(JWTAuthentication):
    """Checks the token and limits the database transaction to the user's shop."""

    def get_user(self, validated_token):
        user = (
            User.objects.select_related("shop")
            .filter(pk=validated_token.get("user_id"))
            .first()
        )
        if user is None or validated_token.get("ver") != user.token_version:
            raise AuthenticationFailed("Please sign in again.", code="session_ended")
        check_account(user)
        if user.role == User.Role.ADMIN:
            set_bypass()
        else:
            set_tenant(user.shop_id)
        return user
