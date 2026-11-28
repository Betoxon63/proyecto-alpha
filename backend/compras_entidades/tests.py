import base64
import tempfile
from unittest.mock import patch
from django.db import connection
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient

from usuarios_rbac.models import Rol, Usuario
from catalogo_inventario.models import Categoria, UnidadMedida, Articulo
from cardex_auditoria.models import MovimientoArticulo
from compras_entidades import views_digitalizacion
from .models import Proveedor, Factura, DetalleFactura, SolicitudReposicion


class FlujoFinanzasBodegaFacturasTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.rol_bodega, _ = Rol.objects.get_or_create(nombre=Rol.BODEGA)
        self.rol_finanzas, _ = Rol.objects.get_or_create(nombre=Rol.FINANZAS)

        self.bodega_user = Usuario.objects.create_user(
            correo_electronico='bodega_flujo@fyag.cl',
            nombre='Encargado Bodega',
            rut='77777777-7',
            password='ClaveSegura2026!',
            id_rol=self.rol_bodega,
        )
        self.finanzas_user = Usuario.objects.create_user(
            correo_electronico='finanzas_flujo@fyag.cl',
            nombre='Encargado Finanzas',
            rut='88888888-8',
            password='ClaveSegura2026!',
            id_rol=self.rol_finanzas,
        )

        self.proveedor = Proveedor.objects.create(
            rut='76543210-3',
            razon_social='Distribuidora Cordillera SpA',
            direccion='Longitudinal Sur 100',
            region='Ñuble',
            comuna='Chillán',
            ciudad='Chillán',
        )

        self.categoria = Categoria.objects.create(nombre='Materiales Básicos')
        self.unidad = UnidadMedida.objects.create(nombre='SACO')

        self.art_cemento = Articulo.objects.create(
            codigo_barra=780100001,
            nombre='Cemento Polpaico 25 kg',
            id_categoria=self.categoria,
            id_unidad_medida=self.unidad,
            ubicacion='Pasillo 1',
            stock_disponible=0,
            stock_minimo=10,
            stock_comprometido=0,
            precio=0,
        )
        self.art_fierro = Articulo.objects.create(
            codigo_barra=780100002,
            nombre='Fierro Estriado 12mm',
            id_categoria=self.categoria,
            id_unidad_medida=self.unidad,
            ubicacion='Pasillo 2',
            stock_disponible=0,
            stock_minimo=10,
            stock_comprometido=0,
            precio=0,
        )

    def test_factura_multiproducto_finanzas_vincula_solicitud_y_bodega_confirma(self):
        # 1. Bodega crea solicitud pendiente para Cemento
        self.client.force_authenticate(user=self.bodega_user)
        res_sol = self.client.post('/api/solicitudes/', {
            'id_articulo': self.art_cemento.id_articulo,
            'cantidad_solicitada': 100,
            'observacion_bodega': 'Reposición urgente obra',
        }, format='json')
        self.assertEqual(res_sol.status_code, status.HTTP_201_CREATED)
        id_sol_cemento = res_sol.data['id_solicitud']

        # 2. Finanzas registra factura multi-producto con Cemento (120) y Fierro (80 con 5% desc)
        self.client.force_authenticate(user=self.finanzas_user)
        res_fac = self.client.post('/api/facturas/', {
            'id_proveedor': self.proveedor.id_proveedor,
            'numero_documento': 1203,
            'fecha_ingreso': '2026-11-28',
            'descuento_1': 0,
            'descuento_2': 0,
            'descuento_3': 0,
            'detalles': [
                {
                    'id_articulo': self.art_cemento.id_articulo,
                    'cantidad': 120,
                    'precio_unitario': 4290,
                    'descuento_porcentaje': 0,
                    'id_solicitud': id_sol_cemento,
                },
                {
                    'id_articulo': self.art_fierro.id_articulo,
                    'cantidad': 80,
                    'precio_unitario': 7590,
                    'descuento_porcentaje': 5,
                },
            ],
            'observaciones': 'Factura FAC-1203 digitalizada con IA',
        }, format='json')
        self.assertEqual(res_fac.status_code, status.HTTP_201_CREATED)
        self.assertTrue(res_fac.data['pendiente_recepcion'])
        self.assertEqual(DetalleFactura.objects.count(), 2)

        # Verificar que el stock sigue en 0 hasta que Bodega confirme la llegada
        self.art_cemento.refresh_from_db()
        self.art_fierro.refresh_from_db()
        self.assertEqual(self.art_cemento.stock_disponible, 0)
        self.assertEqual(self.art_fierro.stock_disponible, 0)

        # La solicitud pendiente pasó a En camino y se creó una En camino para Fierro
        sol_cemento = SolicitudReposicion.objects.get(pk=id_sol_cemento)
        self.assertEqual(sol_cemento.estado, SolicitudReposicion.EN_CAMINO)
        self.assertEqual(sol_cemento.cantidad_solicitada, 120)

        sol_fierro = SolicitudReposicion.objects.get(id_articulo=self.art_fierro)
        self.assertEqual(sol_fierro.estado, SolicitudReposicion.EN_CAMINO)
        self.assertEqual(sol_fierro.cantidad_solicitada, 80)

        # 3. Bodega confirma recepción física de ambos materiales
        self.client.force_authenticate(user=self.bodega_user)
        res_conf_1 = self.client.post(f'/api/solicitudes/{sol_cemento.id_solicitud}/confirmar-recepcion/')
        res_conf_2 = self.client.post(f'/api/solicitudes/{sol_fierro.id_solicitud}/confirmar-recepcion/')
        self.assertEqual(res_conf_1.status_code, status.HTTP_200_OK)
        self.assertEqual(res_conf_2.status_code, status.HTTP_200_OK)

        self.art_cemento.refresh_from_db()
        self.art_fierro.refresh_from_db()
        self.assertEqual(self.art_cemento.stock_disponible, 120)
        self.assertEqual(self.art_cemento.precio, 4290)
        self.assertEqual(self.art_fierro.stock_disponible, 80)
        self.assertEqual(self.art_fierro.precio, 7590)

        # Verificar movimientos de Entrada en Cardex
        self.assertTrue(
            MovimientoArticulo.objects.filter(
                id_articulo=self.art_cemento,
                cantidad=120,
                id_tipo_movimiento__nombre='Entrada'
            ).exists()
        )
        self.assertTrue(
            MovimientoArticulo.objects.filter(
                id_articulo=self.art_fierro,
                cantidad=80,
                id_tipo_movimiento__nombre='Entrada'
            ).exists()
        )


class DigitalizarMaterialIATests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.rol_bodega, _ = Rol.objects.get_or_create(nombre=Rol.BODEGA)
        self.rol_supervisor, _ = Rol.objects.get_or_create(nombre=Rol.SUPERVISOR)

        self.bodega_user = Usuario.objects.create_user(
            correo_electronico='bodega_ia@fyag.cl',
            nombre='Bodega IA',
            rut='33333333-3',
            password='ClaveSegura2026!',
            id_rol=self.rol_bodega,
        )
        self.supervisor_user = Usuario.objects.create_user(
            correo_electronico='supervisor_ia@fyag.cl',
            nombre='Supervisor IA',
            rut='44444444-4',
            password='ClaveSegura2026!',
            id_rol=self.rol_supervisor,
        )

        self.cat_materiales = Categoria.objects.create(nombre='Materiales Básicos')
        self.cat_fijaciones = Categoria.objects.create(nombre='Ferretería y Fijaciones')
        self.uni_saco = UnidadMedida.objects.create(nombre='SACO')
        self.uni_un = UnidadMedida.objects.create(nombre='UN')

        self.art_existente = Articulo.objects.create(
            codigo_barra=780123450001,
            nombre='Cemento Polpaico 25 kg',
            id_categoria=self.cat_materiales,
            id_unidad_medida=self.uni_saco,
            ubicacion='Pasillo 1',
            stock_disponible=0,
            stock_minimo=5,
            stock_comprometido=0,
            precio=0,
        )

    def test_bodega_digitaliza_material_con_stock_cero_y_catalogo_real(self):
        self.client.force_authenticate(user=self.bodega_user)
        salida_mock = {
            'motor_ia': 'Google Gemini (gemini-3-flash-preview)',
            'materiales': [
                {
                    'codigo_barra': '780999888777',
                    'nombre': 'Tornillo Volcanita 6 × 1%; Galv',
                    'categoria_sugerida': 'Ferretería y Fijaciones',
                    'unidad_sugerida': 'unidad',
                    'ubicacion_sugerida': 'Estante B2',
                    'stock_minimo_sugerido': 25,
                }
            ],
        }

        with patch.object(
            views_digitalizacion.ExtractorDocumentos,
            'procesar_material_base64',
            return_value=salida_mock,
        ):
            res = self.client.post(
                '/api/digitalizacion/analizar-material/',
                {'imagen_b64': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', 'motor': 'gemini'},
                format='json',
            )

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        materiales = res.data['materiales']
        self.assertEqual(len(materiales), 1)
        mat = materiales[0]
        self.assertEqual(mat['codigo_barra'], '780999888777')
        self.assertFalse(mat['codigo_generado'])
        self.assertNotIn('×', mat['nombre'])
        self.assertNotIn(';', mat['nombre'])
        self.assertEqual(mat['id_categoria'], self.cat_fijaciones.id_categoria)
        self.assertEqual(mat['id_unidad_medida'], self.uni_un.id_unidad_medida)
        self.assertEqual(mat['stock_minimo'], 25)
        self.assertEqual(mat['stock_disponible'], 0)
        self.assertEqual(mat['stock_comprometido'], 0)
        self.assertEqual(mat['precio'], 0)
        self.assertFalse(mat['existe_db'])

    def test_bodega_detecta_duplicado_en_catalogo(self):
        self.client.force_authenticate(user=self.bodega_user)
        salida_mock = {
            'motor_ia': 'Ollama Local (qwen2.5vl:3b)',
            'materiales': [
                {
                    'codigo_barra': '780123450001',
                    'nombre': 'Cemento Polpaico 25 kg',
                    'categoria_sugerida': 'Materiales Básicos',
                    'unidad_sugerida': 'bolsa',
                    'ubicacion_sugerida': 'Pasillo 1',
                    'stock_minimo_sugerido': 5,
                }
            ],
        }

        with patch.object(
            views_digitalizacion.ExtractorDocumentos,
            'procesar_material_base64',
            return_value=salida_mock,
        ):
            res = self.client.post(
                '/api/digitalizacion/analizar-material/',
                {'imagen_b64': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', 'motor': 'local'},
                format='json',
            )

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        mat = res.data['materiales'][0]
        self.assertTrue(mat['existe_db'])
        self.assertEqual(mat['id_articulo_existente'], self.art_existente.id_articulo)
        self.assertEqual(mat['id_unidad_medida'], self.uni_saco.id_unidad_medida)
        self.assertEqual(mat['stock_disponible'], 0)

    def test_rbac_bloquea_supervisor_en_digitalizacion_material(self):
        self.client.force_authenticate(user=self.supervisor_user)
        res = self.client.post(
            '/api/digitalizacion/analizar-material/',
            {'imagen_b64': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', 'motor': 'gemini'},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_interruptor_maestro_ia_apagado_retorna_503(self):
        with connection.cursor() as cursor:
            cursor.execute(
                """
                CREATE TABLE IF NOT EXISTS configuracion_sistema (
                    clave VARCHAR(50) PRIMARY KEY,
                    valor VARCHAR(255) NOT NULL,
                    descripcion VARCHAR(255)
                );
                """
            )
            cursor.execute(
                """
                INSERT INTO configuracion_sistema (clave, valor, descripcion)
                VALUES ('IA_DIGITALIZACION_ACTIVA', 'false', 'Prueba apagado')
                ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;
                """
            )

        self.client.force_authenticate(user=self.bodega_user)
        res = self.client.post(
            '/api/digitalizacion/analizar-material/',
            {'imagen_b64': 'data:image/jpeg;base64,/9j/4AAQSkZJRg==', 'motor': 'gemini'},
            format='json',
        )
        self.assertEqual(res.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
