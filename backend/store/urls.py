from django.urls import path

from . import views

urlpatterns = [
    path("shop/device", views.DeviceView.as_view()),
    path("shop/sync/push", views.PushView.as_view()),
    path("shop/sync/pull", views.PullView.as_view()),
    path("shop/profile", views.ProfileView.as_view()),
    path("shop/catalog", views.CatalogView.as_view()),
    path("shop/products/<uuid:pk>/photo", views.PhotoView.as_view()),
    path("shop/sales", views.SaleListView.as_view()),
    path("shop/sales/<uuid:pk>", views.SaleDetailView.as_view()),
    path("shop/sales/<uuid:pk>/pdf", views.SalePdfView.as_view()),
    path("shop/reports/sales", views.SalesReportView.as_view()),
    path("shop/reports/stock", views.StockReportView.as_view()),
    path("shop/movements", views.MovementListView.as_view()),
    path("public/bills/<str:token>", views.PublicBillView.as_view()),
    path("public/bills/<str:token>/pdf", views.PublicBillPdfView.as_view()),
]
