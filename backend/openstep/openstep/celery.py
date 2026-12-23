import os

from celery import Celery

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'openstep.settings')

app = Celery('openstep')
# All Celery settings are read from Django settings prefixed with CELERY_
app.config_from_object('django.conf:settings', namespace='CELERY')
app.autodiscover_tasks()
