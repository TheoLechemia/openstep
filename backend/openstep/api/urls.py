from django.urls import path, include
from rest_framework.routers import DefaultRouter

from . import views
from notification import views as notification_views


router = DefaultRouter()
router.register(r'steps', views.StepViewSet)
router.register(r'travels', views.TravelViewSet)
router.register(r'comments', views.CommentiewSet)
router.register(r'medias', views.MediaViewSet)

urlpatterns = [
    path('', include(router.urls)),
    path('auth/login/', views.LoginView.as_view(), name='auth-login'),
    path('auth/logout/', views.LogoutView.as_view(), name='auth-logout'),
    path('auth/me/', views.MeView.as_view(), name='auth-me'),
    path('push/public-key/', notification_views.PushPublicKeyView.as_view(), name='push-public-key'),
    path('push/devices/', notification_views.DeviceView.as_view(), name='push-devices'),
    path('notifications/', notification_views.ListAppNotificationView.as_view(), name='notifications'),
    path('notifications/read/', notification_views.MarkAppNotificationsReadView.as_view(), name='notifications-read'),
    path(
        'travels/<uuid:uuid>/subscription/',
        notification_views.TravelSubscriptionView.as_view(),
        name='travel-subscription',
    ),
]
