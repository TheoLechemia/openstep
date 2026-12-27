from django.contrib.auth import authenticate
from rest_framework import serializers, viewsets, status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated, SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_gis import serializers as gis_serializers
from django.contrib.gis.db.models import PointField
from django.db.models.functions import Coalesce
from django.db.models import Count, OuterRef, Prefetch, Q, Subquery

from step.models import Step, Travel, Media, Comments
from notification.tasks import schedule_new_step_notification
from api.permissions import TravelStepOwner, TravelOwner

# ---------------------------------------------------------------------------
# Serializers
# ---------------------------------------------------------------------------

class CommentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Comments
        fields = "__all__"


class MediaSerializer(serializers.ModelSerializer):
    caption = serializers.CharField(source="legend", allow_null=True, required=False)
    src = serializers.SerializerMethodField()
    thumb = serializers.SerializerMethodField()
    media_type = serializers.ReadOnlyField()

    class Meta:
        model = Media
        fields = ('id', 'src', "thumb", "caption", "media_type", "width", "height")

    def _absolute_url(self, url):
        if not url:
            return None
        request = self.context.get("request")
        return request.build_absolute_uri(url) if request else url

    def get_src(self, obj):
        return self._absolute_url(obj.file_url)

    def get_thumb(self, obj):
        return self._absolute_url(obj.file_url)


class MediaUploadSerializer(serializers.ModelSerializer):
    """Used to create a new Media record (file upload)."""
    class Meta:
        model = Media
        fields = ('id', 'legend', 'image_file', 'video_file', 'step')


class MediaUpdateSerializer(serializers.ModelSerializer):
    """Used to update editable fields of an existing Media (legend only)."""
    class Meta:
        model = Media
        fields = ('id', 'legend')


class TravelSerializerNoStep(serializers.ModelSerializer):
    class Meta:
        model = Travel
        fields = ["name", "id", "uuid", "description"]


class StepSerializer(gis_serializers.GeoFeatureModelSerializer):
    medias = MediaSerializer(many=True)
    first_image = MediaSerializer()
    travel = TravelSerializerNoStep()
    comments = CommentSerializer(many=True)

    class Meta:
        model = Step
        fields = (
            'travel', 'positional_step', 'comments', 'id', 'name', 'location',
            'description', 'date', 'medias', 'first_image', 'day_of_travel',
            'country', 'state', 'published'
        )
        geo_field = "location"


class StepWriteSerializer(gis_serializers.GeoFeatureModelSerializer):
    """Minimal serializer used for step creation / update."""
    class Meta:
        model = Step
        fields = ('id', 'name', 'location', 'description', 'date', 'travel', 'positional_step', 'published')
        geo_field = "location"


class TravelSerializer(serializers.ModelSerializer):
    steps = StepSerializer(many=True)
    main_photo = serializers.SerializerMethodField()
    owners = serializers.PrimaryKeyRelatedField(many=True, read_only=True)

    class Meta:
        model = Travel
        fields = "__all__"

    def get_main_photo(self, obj):
        request = self.context.get("request")
        if obj.main_photo and hasattr(obj.main_photo, 'url'):
            return request.build_absolute_uri(obj.main_photo.url) if request else obj.main_photo.url
        return None


class TravelListSerializer(TravelSerializer):
    """Travel list: no steps, only their count and where the first one is."""
    steps = None
    steps_count = serializers.IntegerField(read_only=True)
    first_step = serializers.SerializerMethodField()

    class Meta:
        model = Travel
        fields = (
            'id', 'uuid', 'name', 'description', 'start_date', 'end_date',
            'main_photo', 'is_public', 'owners', 'steps_count', 'first_step',
        )

    def get_first_step(self, obj):
        """[lon, lat], like GeoJSON coordinates"""
        location = obj.first_step_location
        return [location.x, location.y] if location else None


class TravelWriteSerializer(serializers.ModelSerializer):
    """Used for creating / updating a travel (multipart form)."""
    class Meta:
        model = Travel
        fields = ('id', 'uuid', 'name', 'description', 'start_date', 'end_date', 'main_photo', 'is_public')


# ---------------------------------------------------------------------------
# Auth views
# ---------------------------------------------------------------------------

class LoginView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        username = request.data.get('username', '').strip()
        password = request.data.get('password', '')
        if not username or not password:
            return Response({'error': 'username and password required'}, status=status.HTTP_400_BAD_REQUEST)
        user = authenticate(request, username=username, password=password)
        if user is None:
            return Response({'error': 'Invalid credentials'}, status=status.HTTP_401_UNAUTHORIZED)
        token, _ = Token.objects.get_or_create(user=user)
        return Response({
            'token': token.key,
            'user': {'id': user.id, 'username': user.username, 'email': user.email},
        })


class LogoutView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        Token.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({'id': request.user.id, 'username': request.user.username, 'email': request.user.email})


# ---------------------------------------------------------------------------
# ViewSets
# ---------------------------------------------------------------------------

class StepViewSet(viewsets.ModelViewSet):
    queryset = Step.objects.all().prefetch_related("medias").order_by('date')
    filterset_fields = ['name', 'travel']
    page_size = 300
    max_page_size = 500

    def get_serializer_class(self):
        if self.action in ('create', 'update', 'partial_update'):
            return StepWriteSerializer
        return StepSerializer

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            return [AllowAny()]
        # The add_media action is a multipart upload against an existing Step
        # and does not include a travel id in the request body. We rely on
        # the explicit ownership check inside `add_media` (below), so only
        # require authentication here and skip the view-level TravelStepOwner
        # has_permission check which expects a travel id in the payload.
        if self.action == 'add_media':
            return [IsAuthenticated()]
        return [IsAuthenticated(), TravelStepOwner()]

    def perform_create(self, serializer):
        step = serializer.save()
        schedule_new_step_notification(step, author=self.request.user)

    def perform_update(self, serializer):
        was_published = serializer.instance.published
        step = serializer.save()
        # Notify only when the step becomes visible (draft → published)
        if not was_published:
            schedule_new_step_notification(step, author=self.request.user)


    @action(detail=True, methods=['post'], url_path='medias', url_name='medias')
    def add_media(self, request, pk=None):
        step = self.get_object()
        if not step.travel.owners.filter(id=request.user.id).exists():
            return Response({'error': 'Permission denied'}, status=status.HTTP_403_FORBIDDEN)
        data = {'legend': request.data.get('legend', '') or '', 'step': step.id}
        if 'image_file' in request.FILES:
            data['image_file'] = request.FILES['image_file']
        if 'video_file' in request.FILES:
            data['video_file'] = request.FILES['video_file']
        serializer = MediaUploadSerializer(data=data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def get_queryset(self):
        qs = super().get_queryset()
        if self.action == "list":
            if self.request.user and self.request.user.is_authenticated:
                return qs
            return qs.filter(published=True)
        return qs


class MediaViewSet(viewsets.ModelViewSet):
    """Allows deleting and updating (legend) an existing Media.

    Only owners of the travel the media belongs to may write.
    """
    queryset = Media.objects.select_related('step__travel')
    http_method_names = ['get', 'patch', 'delete', 'head', 'options']

    def get_serializer_class(self):
        if self.action == 'partial_update':
            return MediaUpdateSerializer
        return MediaSerializer

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            return [AllowAny()]
        return [IsAuthenticated(), TravelOwner()]

    def perform_destroy(self, instance):
        # delete file
        instance.delete_file()
        # delete instance
        super().perform_destroy(instance)



class TravelViewSet(viewsets.ModelViewSet):
    # Do not prefetch steps at class level; get_queryset will decide when
    # and how to prefetch (published-only for anonymous users).
    queryset = Travel.objects.all()
    lookup_field = "uuid"

    def get_serializer_class(self):
        if self.action in ('create', 'update', 'partial_update'):
            return TravelWriteSerializer
        if self.action == 'list':
            return TravelListSerializer
        return TravelSerializer
    

    def get_permissions(self):
        if self.request.method in SAFE_METHODS:
            return [AllowAny()]
        else :
            return [IsAuthenticated(), TravelOwner()]

    def get_queryset(self):
        queryset = super().get_queryset()

        # For list view: only show public travels. Also prefetch steps
        # according to authentication (anonymous -> only published steps).
        if self.action == 'list':
            user = self.request.user
            authenticated = user and user.is_authenticated
            # Published steps only
            steps = Step.objects.filter(travel=OuterRef('pk'), published=True)
            queryset = queryset.annotate(
                steps_count=Coalesce(Subquery(
                    steps.order_by().values('travel').annotate(n=Count('id')).values('n')
                ), 0),
                first_step_location=Subquery(
                    steps.order_by('date').values('location')[:1], output_field=PointField()
                ),
            )
            # Authenticated users: show public travels + those they own (even if private)
            if authenticated:
                return queryset.filter(Q(is_public=True) | Q(owners__id=user.id)).distinct()
            # Anonymous users: only public travels
            return queryset.filter(is_public=True)


        # For retrieve view (get one): prefetch steps, but for anonymous users only
        # include published steps.
        if self.action == 'retrieve':
            # Anonymous users: only published steps.
            if not (self.request.user and self.request.user.is_authenticated):
                return queryset.prefetch_related(Prefetch('steps', queryset=Step.objects.filter(published=True)))

            # Authenticated users: include unpublished steps only for travels
            # they own (otherwise only published steps).
            steps_qs = Step.objects.filter(Q(published=True) | Q(travel__owners__id=self.request.user.id)).distinct()

            return queryset.prefetch_related(Prefetch('steps', queryset=steps_qs))

        return queryset

    def perform_create(self, serializer):
        travel = serializer.save()
        travel.owners.add(self.request.user)

    @action(detail=False, methods=['get'], url_path='mine')
    def mine(self, request):
        queryset = Travel.objects.filter(owners__id=request.user.id).prefetch_related("steps")
        serializer = TravelSerializer(queryset, many=True, context={'request': request})
        return Response(serializer.data)


class CommentiewSet(viewsets.ModelViewSet):
    permission_classes = [AllowAny]
    queryset = Comments.objects.all()
    serializer_class = CommentSerializer

    def post(self, request, format=None):
        serializer = self.serializer_class(data=request.data)
        if serializer.is_valid():
            return Response(serializer(request.data).data, status=status.HTTP_201_CREATED)
        return Response({'Bad Request': "Invalid Data..."}, status=status.HTTP_400_BAD_REQUEST)
