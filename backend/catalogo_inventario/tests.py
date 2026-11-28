from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from usuarios_rbac.models import Rol, Usuario
from .models import Categoria, UnidadMedida, Articulo


class CatalogoInventarioReglasTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.rol_bodega, _ = Rol.objects.get_or_create(nombre=Rol.BODEGA)
        self.rol_finanzas, _ = Rol.objects.get_or_create(nombre=Rol.FINANZAS)

        self.bodega_user = Usuario.objects.create_user(
            correo_electronico='bodega_cat@fyag.cl',
            nombre='Bodega Cat',
            rut='55555555-5',
            password='ClaveSegura2026!',
            id_rol=self.rol_bodega,
        )
        self.finanzas_user = Usuario.objects.create_user(
            correo_electronico='finanzas_cat@fyag.cl',
            nombre='Finanzas Cat',
            rut='66666666-6',
            password='ClaveSegura2026!',
            id_rol=self.rol_finanzas,
        )
        self.categoria = Categoria.objects.create(nombre='Ferretería')
        self.unidad = UnidadMedida.objects.create(nombre='UN')

    def test_bodega_solo_crea_material_con_stock_cero(self):
        self.client.force_authenticate(user=self.bodega_user)

        res_bloqueado = self.client.post('/api/articulos/', {
            'codigo_barra': 780000001,
            'nombre': 'Perno Hexagonal 1/2',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Pasillo A',
            'stock_disponible': 20,
            'stock_minimo': 5,
            'stock_comprometido': 0,
            'precio': 0,
        }, format='json')
        self.assertEqual(res_bloqueado.status_code, status.HTTP_400_BAD_REQUEST)

        res_comprometido = self.client.post('/api/articulos/', {
            'codigo_barra': 780000002,
            'nombre': 'Perno Hexagonal 3/8',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Pasillo A',
            'stock_disponible': 0,
            'stock_minimo': 5,
            'stock_comprometido': 10,
            'precio': 0,
        }, format='json')
        self.assertEqual(res_comprometido.status_code, status.HTTP_400_BAD_REQUEST)

        res_ok = self.client.post('/api/articulos/', {
            'codigo_barra': 780000003,
            'nombre': 'Perno Hexagonal 1/4',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Pasillo A',
            'stock_disponible': 0,
            'stock_minimo': 5,
            'stock_comprometido': 0,
            'precio': 0,
        }, format='json')
        self.assertEqual(res_ok.status_code, status.HTTP_201_CREATED)
        art = Articulo.objects.get(codigo_barra=780000003)
        self.assertEqual(art.stock_disponible, 0)
        self.assertEqual(art.stock_comprometido, 0)

    def test_bodega_no_puede_editar_stock_ni_comprometido(self):
        art = Articulo.objects.create(
            codigo_barra=780000004,
            nombre='Cemento Especial',
            id_categoria=self.categoria,
            id_unidad_medida=self.unidad,
            ubicacion='Zona C',
            stock_disponible=0,
            stock_minimo=5,
            stock_comprometido=0,
            precio=0,
        )
        self.client.force_authenticate(user=self.bodega_user)
        res = self.client.put(f'/api/articulos/{art.id_articulo}/', {
            'codigo_barra': 780000004,
            'nombre': 'Cemento Especial',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Zona C2',
            'stock_disponible': 50,
            'stock_minimo': 5,
            'stock_comprometido': 0,
            'precio': 0,
        }, format='json')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)

    def test_finanzas_crea_ficha_desde_ia_con_stock_cero(self):
        self.client.force_authenticate(user=self.finanzas_user)
        res_bad = self.client.post('/api/articulos/', {
            'codigo_barra': 780000005,
            'nombre': 'Malla Acma C-92',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Bodega Central',
            'stock_disponible': 10,
            'stock_minimo': 5,
            'stock_comprometido': 0,
            'precio': 21990,
        }, format='json')
        self.assertEqual(res_bad.status_code, status.HTTP_400_BAD_REQUEST)

        res_ok = self.client.post('/api/articulos/', {
            'codigo_barra': 780000006,
            'nombre': 'Malla Acma C-92',
            'id_categoria': self.categoria.id_categoria,
            'id_unidad_medida': self.unidad.id_unidad_medida,
            'ubicacion': 'Bodega Central',
            'stock_disponible': 0,
            'stock_minimo': 5,
            'stock_comprometido': 0,
            'precio': 21990,
        }, format='json')
        self.assertEqual(res_ok.status_code, status.HTTP_201_CREATED)
