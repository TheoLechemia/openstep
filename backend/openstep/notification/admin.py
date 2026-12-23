from django.contrib import admin

from notification.models import Device, TravelSubscription


@admin.register(Device)
class DeviceAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "endpoint", "created_at")
    list_filter = ("user",)


@admin.register(TravelSubscription)
class TravelSubscriptionAdmin(admin.ModelAdmin):
    list_display = ("id", "travel", "user", "device", "created_at")
    list_filter = ("travel",)
