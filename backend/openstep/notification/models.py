from django.conf import settings
from django.db import models
from django.db.models import Q

from step.models import Travel


class Device(models.Model):
    """A browser (device) registered for Web Push notifications.

    `user` is set when the browser was used while logged in, so that the
    travels followed by that user are delivered to all their devices.
    """

    endpoint = models.URLField(max_length=2048, unique=True)
    p256dh = models.CharField(max_length=255)
    auth = models.CharField(max_length=255)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="devices",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return self.endpoint[:80]

    def as_webpush_info(self) -> dict:
        return {
            "endpoint": self.endpoint,
            "keys": {"p256dh": self.p256dh, "auth": self.auth},
        }

    @classmethod
    def for_travel(cls, travel):
        """Devices to notify for a travel: anonymous followers + all devices of followers with an account."""
        return cls.objects.filter(
            Q(travel_subscriptions__travel=travel)
            | Q(user__travel_subscriptions__travel=travel)
        ).distinct()


class TravelSubscription(models.Model):
    """Someone following a travel: either a user (all their devices) or an anonymous device."""

    travel = models.ForeignKey(
        Travel, on_delete=models.CASCADE, related_name="subscriptions"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="travel_subscriptions",
    )
    device = models.ForeignKey(
        Device,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="travel_subscriptions",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(user__isnull=False) ^ Q(device__isnull=False),
                name="travel_subscription_user_xor_device",
            ),
            models.UniqueConstraint(
                fields=["travel", "user"], name="unique_travel_subscription_user"
            ),
            models.UniqueConstraint(
                fields=["travel", "device"], name="unique_travel_subscription_device"
            ),
        ]

    def __str__(self) -> str:
        who = self.user or f"device #{self.device_id}"
        return f"{who} → {self.travel}"


class NotificationReadState(models.Model):
    """Use for app notification, not for device push notification"""

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notification_state",
    )
    last_notif_read = models.DateTimeField(null=True, blank=True)
