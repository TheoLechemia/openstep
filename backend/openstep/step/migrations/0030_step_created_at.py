import django.utils.timezone
from django.db import migrations, models
from django.db.models import F


def init_created_at(apps, schema_editor):
    # Existing steps: the step date is the best guess of their creation date
    Step = apps.get_model("step", "Step")
    Step.objects.update(created_at=F("date"))


class Migration(migrations.Migration):
    dependencies = [
        ("step", "0029_plain_image_fields"),
    ]

    operations = [
        migrations.AddField(
            model_name="step",
            name="created_at",
            field=models.DateTimeField(auto_now_add=True, default=django.utils.timezone.now),
            preserve_default=False,
        ),
        migrations.RunPython(init_created_at, migrations.RunPython.noop),
    ]
