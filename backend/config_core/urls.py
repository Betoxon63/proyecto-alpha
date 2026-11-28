import os
from django.contrib import admin
from django.urls import path, include, re_path
from django.conf import settings
from django.conf.urls.static import static
from django.views.static import serve
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView, TokenBlacklistView

# Importación de controladores y ViewSets por módulo del sistema
from usuarios_rbac.views import LoginView, UsuarioViewSet, RolViewSet
from catalogo_inventario.views import CategoriaViewSet, UnidadMedidaViewSet, ArticuloViewSet
from compras_entidades.views import ClienteViewSet, ProveedorViewSet, FacturaViewSet, SolicitudReposicionViewSet
from compras_entidades.views_digitalizacion import DigitalizarDocumentoView, DigitalizarMaterialView
from cardex_auditoria.views import CardexViewSet
from obras_despachos.views import ObraViewSet, TipoServicioViewSet

# Enrutador central que crea automáticamente las direcciones web para cada uno de los módulos de negocio del sistema.
router = DefaultRouter()

# Módulo de Personal y Cargos.
router.register(r'usuarios', UsuarioViewSet, basename='usuarios')
router.register(r'roles', RolViewSet, basename='roles')

# Módulo de Catálogo e Inventario de Bodega.
router.register(r'categorias', CategoriaViewSet, basename='categorias')
router.register(r'unidades-medida', UnidadMedidaViewSet, basename='unidades-medida')
router.register(r'articulos', ArticuloViewSet, basename='articulos')

# Módulo Comercial, Proveedores, Facturas y Solicitudes de Reposición.
router.register(r'clientes', ClienteViewSet, basename='clientes')
router.register(r'proveedores', ProveedorViewSet, basename='proveedores')
router.register(r'facturas', FacturaViewSet, basename='facturas')
router.register(r'solicitudes', SolicitudReposicionViewSet, basename='solicitudes')

# Módulos de Operaciones en Terreno y Trazabilidad.
router.register(r'cardex', CardexViewSet, basename='cardex')
router.register(r'obras', ObraViewSet, basename='obras')
router.register(r'tipos-servicio', TipoServicioViewSet, basename='tipos-servicio')

# Permite ocultar o cambiar la ruta del panel interno de Django en producción mediante .env.
RUTA_ADMIN = os.environ.get('DJANGO_ADMIN_URL', 'admin/')

urlpatterns = [
    # Panel interno de administración de Django.
    path(RUTA_ADMIN, admin.site.urls),

    # Rutas de inicio de sesión, renovación de sesión y cierre seguro.
    path('api/token/', LoginView.as_view(), name='token_obtain_pair'),
    path('api/token/refresh/', TokenRefreshView.as_view(), name='token_refresh'),
    path('api/token/logout/', TokenBlacklistView.as_view(), name='token_blacklist'),

    # Endpoint de Digitalización Inteligente de Guías y Facturas mediante IA local (Ollama) o Gemini
    path('api/digitalizacion/analizar/', DigitalizarDocumentoView.as_view(), name='digitalizar_documento'),
    path('api/digitalizacion/analizar-material/', DigitalizarMaterialView.as_view(), name='digitalizar_material'),

    # Todas las rutas de los módulos del sistema bajo el prefijo /api/.
    path('api/', include(router.urls)),
]

# Servidor de archivos multimedia de respaldo físico (desarrollo y producción)
if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
else:
    urlpatterns += [
        re_path(r'^media/(?P<path>.*)$', serve, {'document_root': settings.MEDIA_ROOT}),
    ]
