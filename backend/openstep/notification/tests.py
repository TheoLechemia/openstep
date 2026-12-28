import os
import shutil
import tempfile
from datetime import date, datetime
from unittest import mock

from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.gis.geos import Point
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from notification.models import Device, NotificationReadState, TravelSubscription
from notification.tasks import notify_new_step
from step.models import Comments, Step, Travel

TEST_MEDIA_ROOT = tempfile.mkdtemp(prefix="test_media_")

GIF_BYTES = (
    b'GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff\x21'
    b'\xf9\x04\x01\x00\x00\x00\x00\x2c\x00\x00\x00\x00\x01\x00\x01\x00'
    b'\x00\x02\x02D\x01\x00;'
)


def browser_subscription(n=1):
    return {
        "endpoint": f"https://push.example.com/send/{n}",
        "keys": {"p256dh": f"p256dh-{n}", "auth": f"auth-{n}"},
    }


@override_settings(MEDIA_ROOT=TEST_MEDIA_ROOT, WEBPUSH_VAPID_PRIVATE_KEY="test-key")
class NotificationTestBase(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.owner = User.objects.create_user(username="owner", password="pass1234")
        self.follower = User.objects.create_user(username="follower", password="pass1234")
        self.travel = Travel.objects.create(
            name="Trip",
            description="d",
            start_date=date(2024, 1, 1),
            main_photo=SimpleUploadedFile("cover.gif", GIF_BYTES, content_type="image/gif"),
        )
        self.travel.owners.add(self.owner)
        self.url = f"/api/travels/{self.travel.uuid}/subscription/"
        # Step.save() reverse-geocodes with Nominatim: no network in tests
        patcher = mock.patch("step.models.Nominatim")
        patcher.start().return_value.reverse.return_value = None
        self.addCleanup(patcher.stop)

    def tearDown(self):
        media_root = getattr(settings, "MEDIA_ROOT", None)
        if media_root and os.path.exists(media_root):
            shutil.rmtree(media_root)

    def login(self, user):
        token = Token.objects.create(user=user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")


class TravelSubscriptionAPITest(NotificationTestBase):
    def test_anonymous_subscribes_with_its_browser(self):
        resp = self.client.post(self.url, {"subscription": browser_subscription()}, format="json")
        self.assertEqual(resp.status_code, 201)
        sub = TravelSubscription.objects.get(travel=self.travel)
        self.assertIsNone(sub.user)
        self.assertEqual(sub.device.endpoint, browser_subscription()["endpoint"])

        endpoint = browser_subscription()["endpoint"]
        resp = self.client.get(self.url, {"device_endpoint": endpoint})
        self.assertTrue(resp.json()["subscribed"])

        resp = self.client.delete(f"{self.url}?device_endpoint={endpoint}")
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(TravelSubscription.objects.exists())

    def test_subscribing_twice_is_idempotent(self):
        for _ in range(2):
            self.client.post(self.url, {"subscription": browser_subscription()}, format="json")
        self.assertEqual(TravelSubscription.objects.count(), 1)
        self.assertEqual(Device.objects.count(), 1)

    def test_logged_in_user_subscribes_with_account(self):
        self.login(self.follower)
        resp = self.client.post(self.url, {"subscription": browser_subscription()}, format="json")
        self.assertEqual(resp.status_code, 201)
        sub = TravelSubscription.objects.get(travel=self.travel)
        self.assertEqual(sub.user, self.follower)
        self.assertIsNone(sub.device)
        self.assertEqual(Device.objects.get().user, self.follower)

        # Seen as subscribed from any device of the account
        self.assertTrue(self.client.get(self.url).json()["subscribed"])
        self.client.delete(self.url)
        self.assertFalse(TravelSubscription.objects.exists())

    def test_anonymous_cannot_unsubscribe_someone_else(self):
        self.client.post(self.url, {"subscription": browser_subscription(1)}, format="json")
        self.client.delete(f"{self.url}?device_endpoint={browser_subscription(2)['endpoint']}")
        self.client.delete(self.url)
        self.assertEqual(TravelSubscription.objects.count(), 1)

    def test_rejects_non_https_endpoint(self):
        sub = browser_subscription()
        sub["endpoint"] = "http://internal-service/hook"
        resp = self.client.post(self.url, {"subscription": sub}, format="json")
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(Device.objects.exists())

    def test_device_registration_links_browser_to_user(self):
        self.client.post(self.url, {"subscription": browser_subscription()}, format="json")
        self.login(self.follower)
        resp = self.client.post("/api/push/devices/", browser_subscription(), format="json")
        self.assertEqual(resp.status_code, 204)
        self.assertEqual(Device.objects.get().user, self.follower)


class StepNotificationTest(NotificationTestBase):
    def step_payload(self, published=True, positional=False):
        return {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [2.35, 48.85]},
            "properties": {
                "name": "Paris",
                "date": "2024-01-02T10:00:00",
                "travel": self.travel.id,
                "published": published,
                "positional_step": positional,
            },
        }

    def create_step(self, **kwargs):
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post("/api/steps/", self.step_payload(**kwargs), format="json")

    @mock.patch("notification.tasks.notify_new_step.delay")
    def test_publishing_a_step_queues_a_notification(self, delay):
        self.login(self.owner)
        resp = self.create_step()
        self.assertEqual(resp.status_code, 201, resp.content)
        delay.assert_called_once_with(resp.json()["id"], self.owner.id)

    @mock.patch("notification.tasks.notify_new_step.delay")
    def test_draft_and_positional_steps_do_not_notify(self, delay):
        self.login(self.owner)
        self.create_step(published=False)
        self.create_step(positional=True)
        delay.assert_not_called()

    @mock.patch("notification.tasks.notify_new_step.delay")
    def test_publishing_a_draft_notifies_once(self, delay):
        self.login(self.owner)
        step_id = self.create_step(published=False).json()["id"]
        for _ in range(2):
            with self.captureOnCommitCallbacks(execute=True):
                self.client.patch(f"/api/steps/{step_id}/", {"properties": {"published": True}}, format="json")
        delay.assert_called_once_with(step_id, self.owner.id)

    @mock.patch("notification.tasks.notify_new_step.delay", side_effect=ConnectionError("broker down"))
    def test_broker_down_does_not_break_step_creation(self, _delay):
        self.login(self.owner)
        self.assertEqual(self.create_step().status_code, 201)


class NotifyNewStepTaskTest(NotificationTestBase):
    def setUp(self):
        super().setUp()
        self.step = Step.objects.create(
            name="Paris", date="2024-01-02T10:00:00", location=Point(2.35, 48.85), travel=self.travel
        )

    @mock.patch("notification.webpush.webpush")
    def test_sends_to_anonymous_and_account_followers(self, webpush):
        anonymous = Device.objects.create(endpoint="https://p/1", p256dh="k", auth="a")
        TravelSubscription.objects.create(travel=self.travel, device=anonymous)
        for n in (2, 3):  # two devices of the same account
            Device.objects.create(endpoint=f"https://p/{n}", p256dh="k", auth="a", user=self.follower)
        TravelSubscription.objects.create(travel=self.travel, user=self.follower)
        # Not following this travel
        Device.objects.create(endpoint="https://p/4", p256dh="k", auth="a")

        self.assertEqual(notify_new_step(self.step.id), 3)
        endpoints = {c.kwargs["subscription_info"]["endpoint"] for c in webpush.call_args_list}
        self.assertEqual(endpoints, {"https://p/1", "https://p/2", "https://p/3"})

    @mock.patch("notification.webpush.webpush")
    def test_expired_browser_subscription_is_deleted(self, webpush):
        from pywebpush import WebPushException

        device = Device.objects.create(endpoint="https://p/1", p256dh="k", auth="a")
        TravelSubscription.objects.create(travel=self.travel, device=device)
        webpush.side_effect = WebPushException("gone", response=mock.Mock(status_code=410))

        self.assertEqual(notify_new_step(self.step.id), 0)
        self.assertFalse(Device.objects.exists())

    def test_notification_names_the_author(self):
        from notification.tasks import build_new_step_payload

        self.owner.first_name = "Théo"
        self.owner.save()
        body = build_new_step_payload(self.step, self.owner)["notification"]["body"]
        self.assertEqual(body, "Théo posted a new step: Paris")

        # No first name: falls back to the username
        self.owner.first_name = ""
        body = build_new_step_payload(self.step, self.owner)["notification"]["body"]
        self.assertEqual(body, "owner posted a new step: Paris")


class AppNotificationAPITest(NotificationTestBase):
    """In-app notifications: new steps of followed travels + comments on own travels."""

    notif_url = "/api/notifications/"

    def setUp(self):
        super().setUp()
        TravelSubscription.objects.create(travel=self.travel, user=self.follower)

    def create_step(self, travel=None, name="Lisbonne", published=True):
        return Step.objects.create(
            name=name,
            date=datetime(2024, 1, 2),
            location=Point(0, 0),
            travel=travel or self.travel,
            published=published,
        )

    def other_travel(self):
        return Travel.objects.create(
            name="Other",
            description="d",
            start_date=date(2024, 1, 1),
            main_photo=SimpleUploadedFile("other.gif", GIF_BYTES, content_type="image/gif"),
        )

    def test_requires_auth(self):
        self.assertEqual(self.client.get(self.notif_url).status_code, 401)
        self.assertEqual(self.client.post(f"{self.notif_url}read/").status_code, 401)

    def test_new_step_of_followed_travel(self):
        step = self.create_step()
        self.login(self.follower)
        resp = self.client.get(self.notif_url)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(
            resp.json(),
            [
                {
                    "type": "step",
                    "body": "Nouvelle étape sur <b>Trip</b> (owner)",
                    "date": step.created_at.isoformat(),
                    "link": f"/travel/{self.travel.uuid}/step/{step.id}",
                    "unread": True,
                }
            ],
        )

    def test_step_body_names_all_the_owners(self):
        self.travel.owners.add(
            User.objects.create_user(username="bob", first_name="Bob"),
            User.objects.create_user(username="carl"),
        )
        self.create_step(name="")
        self.login(self.follower)
        self.assertEqual(
            self.client.get(self.notif_url).json()[0]["body"],
            "Nouvelle étape sur <b>Trip</b> (owner, Bob, carl)",
        )

    def test_unpublished_or_not_followed_steps_are_ignored(self):
        self.create_step(published=False)
        self.create_step(travel=self.other_travel())
        self.login(self.follower)
        self.assertEqual(self.client.get(self.notif_url).json(), [])

    def test_comment_on_own_travel(self):
        step = self.create_step()
        Comments.objects.create(step=step, _from="Marie", message="Belle vue")
        Comments.objects.create(step=self.create_step(travel=self.other_travel()), message="Pas à moi")
        self.login(self.owner)
        notifications = self.client.get(self.notif_url).json()
        self.assertEqual(len(notifications), 1)
        self.assertEqual(notifications[0]["type"], "comment")
        self.assertEqual(notifications[0]["body"], "<i>Marie</i> a laissé un commentaire sur <b>Lisbonne</b>")
        self.assertEqual(notifications[0]["link"], f"/travel/{self.travel.uuid}/step/{step.id}")

    def test_comment_html_is_escaped(self):
        Comments.objects.create(step=self.create_step(), _from="<script>alert(1)</script>", message="m")
        self.login(self.owner)
        body = self.client.get(self.notif_url).json()[0]["body"]
        self.assertNotIn("<script>", body)
        self.assertIn("&lt;script&gt;", body)

    def test_most_recent_first(self):
        first = self.create_step(name="First")
        self.create_step(name="Second")
        self.login(self.follower)
        links = [notif["link"] for notif in self.client.get(self.notif_url).json()]
        self.assertEqual(links[-1], f"/travel/{self.travel.uuid}/step/{first.id}")

    def test_mark_all_as_read(self):
        old_step = self.create_step()
        self.login(self.follower)
        self.assertEqual([notif["unread"] for notif in self.client.get(self.notif_url).json()], [True])

        resp = self.client.post(f"{self.notif_url}read/")
        self.assertEqual(resp.status_code, 204)
        self.assertIsNotNone(NotificationReadState.objects.get(user=self.follower).last_notif_read)
        # Still listed, but read
        self.assertEqual([notif["unread"] for notif in self.client.get(self.notif_url).json()], [False])

        # Only the steps created after "mark as read" are unread
        step = self.create_step(name="Porto")
        notifications = self.client.get(self.notif_url).json()
        self.assertEqual(
            [(notif["link"], notif["unread"]) for notif in notifications],
            [(step.frontend_link, True), (old_step.frontend_link, False)],
        )
