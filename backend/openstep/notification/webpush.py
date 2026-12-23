import json
import logging

from django.conf import settings
from pywebpush import WebPushException, webpush

from notification.models import Device

logger = logging.getLogger(__name__)

# Push services answer 404/410 when the browser unsubscribed (or was reset)
GONE_STATUSES = (404, 410)


def send_push(device: Device, payload: dict) -> bool:
    """Send one push message. Deletes the device if the push service says its subscription is gone."""
    try:
        webpush(
            subscription_info=device.as_webpush_info(),
            data=json.dumps(payload),
            vapid_private_key=settings.WEBPUSH_VAPID_PRIVATE_KEY,
            # pywebpush mutates the claims dict: build a new one per call
            vapid_claims={"sub": settings.WEBPUSH_VAPID_SUBJECT},
            ttl=settings.WEBPUSH_TTL,
            timeout=10,
        )
        return True
    except WebPushException as exc:
        status = getattr(exc.response, "status_code", None)
        if status in GONE_STATUSES:
            device.delete()
        else:
            logger.warning("Web push to device %s failed: %s", device.pk, exc)
        return False
