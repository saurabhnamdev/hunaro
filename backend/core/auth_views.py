from django.conf import settings
from django.contrib.auth import password_validation
from django.contrib.auth.hashers import check_password, make_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from .auth import check_account
from .models import User
from .serializers import ShopProfileSerializer
from .validators import normalize_phone

_DUMMY_HASH = make_password("not-a-real-password")


class LoginIPThrottle(SimpleRateThrottle):
    scope = "login_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class LoginPhoneThrottle(SimpleRateThrottle):
    """Counts failed attempts only, so normal use never locks an owner out."""

    scope = "login_phone"

    def get_cache_key(self, request, view):
        try:
            phone = normalize_phone(request.data.get("phone"))
        except (DjangoValidationError, AttributeError):
            return None
        return self.cache_format % {"scope": self.scope, "ident": phone}

    def throttle_success(self):
        return True  # recorded by record_failure instead

    def record_failure(self, request, view):
        key = self.get_cache_key(request, view)
        if key:
            now = self.timer()
            history = [t for t in self.cache.get(key, []) if t > now - self.duration]
            self.cache.set(key, [now, *history], self.duration)


def session_payload(user):
    data = {"id": user.pk, "name": user.name, "phone": user.phone, "role": user.role, "shop": None}
    if user.shop:
        data["shop"] = ShopProfileSerializer(user.shop).data
    return data


def signed_in_response(user, include_user=True):
    refresh = RefreshToken.for_user(user)
    refresh["ver"] = user.token_version
    body = {"access": str(refresh.access_token)}
    if include_user:
        body["user"] = session_payload(user)
    response = Response(body)
    response.set_cookie(
        settings.REFRESH_COOKIE,
        str(refresh),
        max_age=int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
        path="/api/auth/",
        httponly=True,
        secure=settings.HTTPS,
        samesite="Strict",
    )
    return response


class SignedOutView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get_authenticate_header(self, request):
        return "Bearer"  # without this DRF turns 401 into 403


class LoginView(SignedOutView):
    throttle_classes = [LoginIPThrottle, LoginPhoneThrottle]

    def post(self, request):
        password = str(request.data.get("password") or "")
        try:
            phone = normalize_phone(request.data.get("phone"))
        except DjangoValidationError as error:
            raise serializers.ValidationError({"phone": error.messages}) from error
        user = User.objects.select_related("shop").filter(phone=phone).first()
        # Always hash once, so timing does not reveal which numbers exist.
        valid = check_password(password, user.password if user else _DUMMY_HASH)
        if not user or not valid:
            LoginPhoneThrottle().record_failure(request, self)
            raise AuthenticationFailed("Wrong mobile number or password.", code="bad_credentials")
        check_account(user)
        return signed_in_response(user)


class RefreshView(SignedOutView):
    def post(self, request):
        try:
            token = RefreshToken(request.COOKIES.get(settings.REFRESH_COOKIE) or "")
        except TokenError as error:
            raise AuthenticationFailed("Please sign in again.", code="session_ended") from error
        user = User.objects.select_related("shop").filter(pk=token.get("user_id")).first()
        if user is None or token.get("ver") != user.token_version:
            raise AuthenticationFailed("Please sign in again.", code="session_ended")
        check_account(user)
        return signed_in_response(user)


class LogoutView(SignedOutView):
    def post(self, request):
        response = Response(status=204)
        response.delete_cookie(settings.REFRESH_COOKIE, path="/api/auth/", samesite="Strict")
        return response


class ChangePasswordView(APIView):
    def post(self, request):
        user = request.user
        if not user.check_password(str(request.data.get("current") or "")):
            raise serializers.ValidationError({"current": ["The current password is wrong."]})
        new = str(request.data.get("new") or "")
        try:
            password_validation.validate_password(new, user)
        except DjangoValidationError as error:
            raise serializers.ValidationError({"new": error.messages}) from error
        user.set_password(new)
        user.token_version += 1
        user.save(update_fields=["password", "token_version"])
        return signed_in_response(user)
