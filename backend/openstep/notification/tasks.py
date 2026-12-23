import logging

from celery import shared_task
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction

from notification.models import Device
from notification.webpush import send_push
from step.models import Step

logger = logging.getLogger(__name__)


def _display_name(user) -> str:
    """First name of the user, or their username if it is not filled in."""
    return user.first_name.strip() or user.username


def _body(step: Step, author) -> str:
    if author is None:
        return f"New step: {step.name}" if step.name else "A new step has been posted"
    who = _display_name(author)
    return f"{who} posted a new step: {step.name}" if step.name else f"{who} posted a new step"


def build_new_step_payload(step: Step, author=None) -> dict:
    """Payload in the format expected by the Angular service worker (ngsw)."""
    travel = step.travel
    return {
        "notification": {
            "title": travel.name,
            "body": _body(step, author),
            "icon": "app-icons/icon-192x192.png",
            "badge": "app-icons/icon-96x96.png",
            "data": {
                "onActionClick": {
                    "default": {
                        "operation": "navigateLastFocusedOrOpen",
                        "url": f"./#/travel/{travel.uuid}/step/{step.pk}",
                    }
                }
            },
        }
    }


@shared_task
def notify_new_step(step_id: int, author_id: int | None = None) -> int:
    """Send a push notification to every follower of the step's travel. Returns the number sent."""
    step = Step.objects.select_related("travel").filter(pk=step_id, published=True).first()
    if step is None:
        return 0
    author = get_user_model().objects.filter(pk=author_id).first() if author_id else None
    payload = build_new_step_payload(step, author)
    return sum(send_push(device, payload) for device in Device.for_travel(step.travel))


def schedule_new_step_notification(step: Step, author=None) -> None:
    """Queue the notification once the step is committed. Never breaks the request if the broker is down.

    `author` is the user who published the step (named in the notification).
    """
    if not settings.WEBPUSH_VAPID_PRIVATE_KEY or step.positional_step or not step.published:
        return

    def enqueue():
        try:
            notify_new_step.delay(step.pk, getattr(author, "pk", None))
        except Exception:
            logger.exception("Could not queue push notification for step %s", step.pk)

    transaction.on_commit(enqueue)
