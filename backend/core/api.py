from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import BasePermission
from rest_framework.views import exception_handler as drf_exception_handler

from .validators import normalize_phone


class Pagination(PageNumberPagination):
    page_size = 30
    page_size_query_param = "page_size"
    max_page_size = 200


def clean_search(request):
    return request.query_params.get("search", "").replace("\x00", "").strip()[:60]


class IsAdmin(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == "admin")


class IsOwner(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == "owner")


class PhoneField(serializers.CharField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        if not value:
            return ""
        try:
            return normalize_phone(value)
        except DjangoValidationError as error:
            raise serializers.ValidationError(error.messages) from error


def first_message(detail):
    """The first readable message inside a DRF error structure."""
    while isinstance(detail, (list, dict)):
        if not detail:
            return "Something is not right. Please check and try again."
        detail = next(iter(detail.values())) if isinstance(detail, dict) else detail[0]
    return str(detail)


def exception_handler(exc, context):
    """Every error has the shape {code, message, fields?}."""
    if isinstance(exc, DjangoValidationError):
        exc = serializers.ValidationError(exc.messages)
    response = drf_exception_handler(exc, context)
    if response is None:
        return None
    detail = getattr(exc, "detail", None)
    first = detail[0] if isinstance(detail, list) and detail else detail
    code = getattr(first, "code", None) or getattr(exc, "default_code", "error")
    data = {"code": code, "message": first_message(response.data)}
    if isinstance(exc, serializers.ValidationError) and isinstance(detail, dict):
        data["fields"] = {key: first_message(value) for key, value in detail.items()}
    response.data = data
    return response
