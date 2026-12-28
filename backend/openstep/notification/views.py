from django.conf import settings
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from notification.models import Device, NotificationReadState, TravelSubscription
from step.models import Comments, Step, Travel


class PushKeysSerializer(serializers.Serializer):
    p256dh = serializers.CharField(max_length=255)
    auth = serializers.CharField(max_length=255)


class BrowserSubscriptionSerializer(serializers.Serializer):
    """The browser Device object (Web Push API), as returned by its toJSON()."""

    endpoint = serializers.URLField(max_length=2048)
    keys = PushKeysSerializer()

    def validate_endpoint(self, value):
        # Push services are always HTTPS; refusing anything else keeps the
        # worker from posting to arbitrary internal URLs.
        if not value.startswith("https://"):
            raise serializers.ValidationError("Push endpoint must use HTTPS.")
        return value


def register_device(data: dict, user) -> Device:
    """Create or update the device, and attach it to the logged-in user if any."""
    defaults = {"p256dh": data["keys"]["p256dh"], "auth": data["keys"]["auth"]}
    if user.is_authenticated:
        defaults["user"] = user
    device, _ = Device.objects.update_or_create(endpoint=data["endpoint"], defaults=defaults)
    return device


class PushPublicKeyView(APIView):
    """VAPID public key the browser needs to subscribe. Empty when push is not configured."""

    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"public_key": settings.WEBPUSH_VAPID_PUBLIC_KEY})

NOTIFICATIONS_LIMIT = 25


class ListAppNotificationView(APIView):
    """In-app notifications (the NOTIFICATIONS_LIMIT last ones): new steps of the followed travels
    + new comments on the user's own travels. `unread`: after the last "mark all as read"."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        state = NotificationReadState.objects.filter(user=request.user).first()
        last_read = state.last_notif_read if state else None

        steps = Step.objects.filter(
            published=True, travel__subscriptions__user=request.user
        ).select_related("travel").prefetch_related("travel__owners")
        comments = Comments.objects.filter(
            step__travel__owners=request.user
        ).select_related("step__travel")

        notifications = [
            step.get_notification() for step in steps.order_by("-created_at")[:NOTIFICATIONS_LIMIT]
        ] + [
            comment.get_notification() for comment in comments.order_by("-date")[:NOTIFICATIONS_LIMIT]
        ]
        notifications.sort(key=lambda notif: notif["date"], reverse=True)
        notifications = notifications[:NOTIFICATIONS_LIMIT]
        for notif in notifications:
            notif["unread"] = last_read is None or notif["date"] > last_read
        return Response(notifications)


class MarkAppNotificationsReadView(APIView):
    """ "Mark all as read": the notifications before this date are no longer unread."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        NotificationReadState.objects.update_or_create(
            user=request.user, defaults={"last_notif_read": timezone.now()}
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class DeviceView(APIView):
    """Register this browser; used after login to receive the travels followed by the account."""

    permission_classes = [AllowAny]

    def post(self, request):
        serializer = BrowserSubscriptionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        register_device(serializer.validated_data, request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class TravelSubscriptionView(APIView):
    """Follow / unfollow a travel.

    Logged-in users follow with their account (all their devices are notified);
    anonymous visitors follow with the current browser only.
    The browser endpoint is passed as `?device_endpoint=` for GET and DELETE.
    """

    permission_classes = [AllowAny]

    def _subscriptions(self, request, travel):
        endpoint = request.query_params.get("device_endpoint")
        qs = TravelSubscription.objects.filter(travel=travel)
        device_filter = qs.filter(device__endpoint=endpoint) if endpoint else qs.none()
        if request.user.is_authenticated:
            return qs.filter(user=request.user) | device_filter
        return device_filter

    def get(self, request, uuid):
        travel = get_object_or_404(Travel, uuid=uuid)
        return Response({"subscribed": self._subscriptions(request, travel).exists()})

    def post(self, request, uuid):
        travel = get_object_or_404(Travel, uuid=uuid)
        serializer = BrowserSubscriptionSerializer(data=request.data.get("subscription"))
        serializer.is_valid(raise_exception=True)
        device = register_device(serializer.validated_data, request.user)
        if request.user.is_authenticated:
            TravelSubscription.objects.get_or_create(travel=travel, user=request.user)
        else:
            TravelSubscription.objects.get_or_create(travel=travel, device=device)
        return Response({"subscribed": True}, status=status.HTTP_201_CREATED)

    def delete(self, request, uuid):
        travel = get_object_or_404(Travel, uuid=uuid)
        self._subscriptions(request, travel).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
