import uuid
from datetime import datetime, time
from typing import Any, Iterable
from django.contrib.gis.db import models
from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.files.images import get_image_dimensions
from django.core.validators import FileExtensionValidator
from django.conf import settings
from django.db.models import DateTimeField, Q
from django.utils.html import format_html
from django.utils.translation import gettext_lazy as _
from django.utils.timezone import now
from pathlib import Path


def validate_video_size(value):
    if value.size > settings.MAX_VIDEO_SIZE:
        raise ValidationError(
            _("Fichier vidéo trop volumineux ( > %(limit)d Mo ).")
            % {"limit": settings.MAX_VIDEO_SIZE // (1024 * 1024)}
        )


from geopy.geocoders import Nominatim

# Create your models here.


class TravelManager(models.Manager):
    def get_authorized(self, request):
        if request.user.is_superuser:
            return super().get_queryset()
        return self.all().prefetch_related("owners").filter(owners__id=request.user.id)


class Travel(models.Model):
    uuid = models.UUIDField(
        default=uuid.uuid4, editable=False, unique=True, db_index=True
    )
    is_public = models.BooleanField(default=True, verbose_name=_("Public"))
    name = models.CharField(max_length=200)
    description = models.CharField()
    start_date = models.DateField()
    end_date = models.DateField(blank=True, null=True)
    # Downscaled in the browser before upload (see frontend image-resize.ts)
    main_photo = models.ImageField(verbose_name=_("File"))
    owners = models.ManyToManyField(User)

    objects = TravelManager()

    # def filter_query_
    def __str__(self) -> str:
        return self.name


# HACK to have
class DateTimeWithoutTZField(DateTimeField):
    def db_type(self, connection):
        return "timestamp"


class Step(models.Model):
    name = models.CharField(null=True)
    date = DateTimeWithoutTZField()
    positional_step = models.BooleanField(
        null=False, default=False, verbose_name=_("Positional step")
    )
    published = models.BooleanField(
        null=False, default=True, verbose_name=_("Publier ?")
    )
    # Creation date (unlike `date`, which the user sets), for the in-app notifications
    created_at = models.DateTimeField(auto_now_add=True)
    location = models.PointField(srid=4326, verbose_name=_("Location"))
    country = models.CharField(null=True, blank=True)
    state = models.CharField(null=True, blank=True)
    description = models.CharField(blank=True, null=True)
    travel = models.ForeignKey(
        Travel,
        on_delete=models.CASCADE,
        related_name="steps",
    )

    @property
    def day_of_travel(self) -> int:
        """Return the day nunmber of travel of this step"""
        delta = self.date - datetime.combine(self.travel.start_date, time())
        return delta.days

    def save(self, *args, **kwargs):
        nominatim = Nominatim(user_agent="openstep")
        response = nominatim.reverse((self.location.y, self.location.x))
        if response:
            if "address" in response.raw:
                self.country = response.raw["address"].get("country", None)
                self.state = response.raw["address"].get("state", None)

        super().save(*args, **kwargs)

    class Meta:
        ordering = ["date"]

    def __str__(self) -> str:
        return self.name or ""

    @property
    def frontend_link(self) -> str:
        """Path of the step page in the frontend"""
        return f"/travel/{self.travel.uuid}/step/{self.id}"

    def _notification_body(self) -> str:
        """« Nouvelle étape sur Road trip (Alice, Bob) »: the travel owners in brackets"""
        owners = sorted(self.travel.owners.all(), key=lambda user: user.id)
        names = ", ".join(user.first_name.strip() or user.username for user in owners)
        return format_html(
            "Nouvelle étape sur <b>{}</b>{}", self.travel.name, f" ({names})" if names else ""
        )

    def get_notification(self) -> dict:
        """In-app notification for a new step"""
        return {
            "type": "step",
            "body": self._notification_body(),
            "date": self.created_at,
            "link": self.frontend_link,
        }

    @property
    def first_image(self):
        # On privilégie une image comme vignette ; un step composé uniquement de vidéos n'a pas de vignette.
        return self.medias.exclude(image_file="").first()


class Media(models.Model):
    legend = models.CharField(blank=True, null=True)
    # Downscaled in the browser before upload (see frontend image-resize.ts)
    image_file = models.ImageField(
        verbose_name=_("Image"),
        blank=True,
        null=True,
    )
    video_file = models.FileField(
        verbose_name=_("Video"),
        upload_to="videos",
        blank=True,
        null=True,
        validators=[
            FileExtensionValidator(allowed_extensions=["mp4"]),
            validate_video_size,
        ],
    )

    step = models.ForeignKey(
        Step,
        on_delete=models.CASCADE,
        related_name="medias",
    )

    # Dimensions of the stored (resized) image, needed by the frontend
    # fullscreen viewer. Filled on save; null for videos.
    width = models.PositiveIntegerField(null=True, blank=True, editable=False)
    height = models.PositiveIntegerField(null=True, blank=True, editable=False)

    def save(self, *args, **kwargs):
        super().save(*args, **kwargs)
        # Read the stored file once written to get its actual dimensions.
        width, height = self.read_image_dimensions()
        if (width, height) != (self.width, self.height):
            self.width, self.height = width, height
            Media.objects.filter(pk=self.pk).update(width=width, height=height)

    def read_image_dimensions(self):
        if not self.image_file:
            return None, None
        try:
            return get_image_dimensions(self.image_file.path)
        except (OSError, ValueError):
            return None, None

    @property
    def media_type(self):
        return "video" if self.video_file else "image"

    @property
    def file_url(self):
        """URL du fichier renseigné (image ou vidéo)."""
        file = self.video_file if self.video_file else self.image_file
        return file.url if file else None

    def clean(self):
        # Un seul des deux fichiers doit être renseigné.
        has_image = bool(self.image_file)
        has_video = bool(self.video_file)
        if has_image == has_video:
            raise ValidationError(
                _(
                    "Un média doit représenter soit une image soit une vidéo, pas les deux ni aucun."
                )
            )

    def delete_file(self):
        image_or_video = (
            getattr(self, "image_file")
            if self.media_type == "image"
            else getattr(self, "video_file")
        )
        file = Path(image_or_video.path)
        if file.exists():
            file.unlink()

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                check=(
                    (Q(image_file="") | Q(image_file__isnull=True))
                    ^ (Q(video_file="") | Q(video_file__isnull=True))
                ),
                name="media_exactly_one_file",
            )
        ]


class Comments(models.Model):
    message = models.TextField()
    date = models.DateTimeField(auto_now=True, blank=True)
    _from = models.CharField(null=True)
    step = models.ForeignKey(
        Step,
        on_delete=models.CASCADE,
        related_name="comments",
    )

    def get_notification(self) -> dict:
        """In-app notification for a new comment"""
        return {
            "type": "comment",
            "body": format_html(
                "<i>{}</i> a laissé un commentaire sur <b>{}</b>",
                self._from or "Anonyme",
                self.step.name or "",
            ),
            "date": self.date,
            "link": self.step.frontend_link,
        }

    def __str__(self) -> str:
        return self.message
