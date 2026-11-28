"""
Controlador API para el procesamiento y digitalización de documentos mediante Inteligencia Artificial.
Permite recibir imágenes de Guías de Despacho del SII o Facturas en papel, procesarlas con el modelo
local de visión Ollama (qwen2.5vl:3b), y enlazar automáticamente los datos extraídos con los registros
existentes en la base de datos de FYAG SpA (proveedores y catálogo de inventario).
"""

import os
import sys
import re
import time
import unicodedata
from django.db import connection
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework import status
from rest_framework.permissions import IsAuthenticated

from .models import Proveedor
from catalogo_inventario.models import Articulo, Categoria, UnidadMedida
from usuarios_rbac.models import Rol
from usuarios_rbac.permissions import registrar_denegacion

# Carga dinámica del módulo central de IA ubicado en IA-digitalizacion
# Esto mantiene la lógica del extractor desacoplada y centralizada en una sola carpeta
RUTA_IA = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "IA-digitalizacion"))
if RUTA_IA not in sys.path:
    sys.path.insert(0, RUTA_IA)

try:
    from extractor import ExtractorDocumentos, formatear_rut, limpiar_rut
except ImportError:
    # Manejo de contingencia si la carpeta del extractor no estuviese presente
    ExtractorDocumentos = None
    formatear_rut = lambda r: r
    limpiar_rut = lambda r: r


# Tabla compartida de alias de unidades chilenas para emparejar con el catálogo real
_GRUPOS_UNIDADES = (
    ('un', 'und', 'unid', 'unidad', 'unidades', 'pza', 'pieza', 'piezas', 'c/u', 'cu'),
    ('saco', 'sacos', 'bolsa', 'bolsas'),
    ('kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'),
    ('m', 'mt', 'mts', 'metro', 'metros', 'ml'),
    ('cj', 'caja', 'cajas'),
    ('l', 'lt', 'lts', 'litro', 'litros', 'gl', 'galon', 'galones'),
    ('tira', 'tiras', 'barra', 'barras'),
    ('pl', 'plancha', 'planchas', 'hoja', 'hojas', 'tablero', 'tableros'),
    ('rollo', 'rollos', 'rl'),
    ('par', 'pares'),
    ('jgo', 'juego', 'juegos', 'kit', 'set'),
    ('m2', 'mt2'),
    ('m3', 'mt3'),
)

# Palabras clave para asignar una categoría real si el texto no coincide literalmente
_REGLAS_CATEGORIAS = (
    (r'cemento|arido|hormig|yeso|cal\b', r'cemento|arido|basico'),
    (r'fierro|acero|barra|estriad|perfil', r'acero|fierro|metal'),
    (r'malla|acma|alambre', r'malla|estructura'),
    (r'placa|osb|madera|pino|terciado|viga|tablon', r'madera|tablero'),
    (r'clavo|tornillo|perno|tuerca|golilla|fijaci|ferreter', r'fijaci|ferreter'),
    (r'pintura|esmalte|brocha|rodillo|barniz|terminaci', r'terminaci|pintura'),
    (r'tubo|cobre|pvc|gasfiter|llave|valvula|fitting|codo', r'gasfiter|plomer|hidraulic'),
    (r'cable|enchufe|interruptor|electric|ampolleta|foco|automatico', r'electric'),
    (r'taladro|sierra|esmeril|martillo|herramienta|llave', r'herramienta'),
)


def _normalizar_clave(texto: str) -> str:
    """Convierte un texto a minúsculas sin tildes ni espacios extremos para comparar con tolerancia."""
    if not texto:
        return ""
    s = unicodedata.normalize('NFKD', str(texto).strip().lower())
    return ''.join(c for c in s if not unicodedata.combining(c))


def _sanitizar_texto_catalogo(texto: str, min_len: int = 3, max_len: int = 100, respaldo: str = 'Material Digitalizado') -> str:
    """Limpia un texto para cumplir estrictamente con validar_texto y límites de largo del catálogo."""
    limpio = str(texto or '').replace('×', 'x').replace('%', ' pct').replace(';', ',')
    limpio = re.sub(r'[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s\-\.\,\/\_\(\)\°\"\'\#\&\|\:]', ' ', limpio)
    limpio = re.sub(r'\s+', ' ', limpio).strip()
    if len(limpio) > max_len:
        limpio = limpio[:max_len].strip()
    if len(limpio) < min_len:
        return respaldo
    return limpio


def _resolver_categoria(sugerida: str, nombre_material: str, categorias_db):
    """Devuelve la instancia Categoria real más adecuada o None si el catálogo no tiene categorías."""
    if not categorias_db:
        return None

    sug_norm = _normalizar_clave(sugerida)
    nom_norm = _normalizar_clave(nombre_material)

    if sug_norm:
        for cat in categorias_db:
            if _normalizar_clave(cat.nombre) == sug_norm:
                return cat
        for cat in categorias_db:
            cat_norm = _normalizar_clave(cat.nombre)
            if sug_norm in cat_norm or cat_norm in sug_norm:
                return cat

    texto_busqueda = f"{sug_norm} {nom_norm}"
    for patron_mat, patron_cat in _REGLAS_CATEGORIAS:
        if re.search(patron_mat, texto_busqueda):
            for cat in categorias_db:
                if re.search(patron_cat, _normalizar_clave(cat.nombre)):
                    return cat

    for cat in categorias_db:
        if re.search(r'general|basico|otro', _normalizar_clave(cat.nombre)):
            return cat

    return categorias_db[0]


def _resolver_unidad(sugerida: str, nombre_material: str, unidades_db):
    """Devuelve la instancia UnidadMedida real más adecuada usando alias chilenos de bodega."""
    if not unidades_db:
        return None

    sug_norm = _normalizar_clave(sugerida)
    nom_norm = _normalizar_clave(nombre_material)

    if sug_norm:
        for uni in unidades_db:
            if _normalizar_clave(uni.nombre) == sug_norm:
                return uni

        for grupo in _GRUPOS_UNIDADES:
            if sug_norm in grupo or any(alias == sug_norm for alias in grupo):
                for uni in unidades_db:
                    u_norm = _normalizar_clave(uni.nombre)
                    if u_norm in grupo:
                        return uni

        for uni in unidades_db:
            u_norm = _normalizar_clave(uni.nombre)
            if sug_norm in u_norm or u_norm in sug_norm:
                return uni

    if nom_norm:
        for grupo in _GRUPOS_UNIDADES:
            if any(re.search(rf'\b{re.escape(alias)}\b', nom_norm) for alias in grupo if len(alias) >= 2):
                for uni in unidades_db:
                    if _normalizar_clave(uni.nombre) in grupo:
                        return uni

    for uni in unidades_db:
        if _normalizar_clave(uni.nombre) in ('un', 'unidad', 'unidades', 'und'):
            return uni

    return unidades_db[0]


def _generar_codigo_unico(codigos_existentes: set, indice: int) -> int:
    """Genera un código numérico positivo de 12 dígitos no presente en el catálogo ni en el lote."""
    base_ts = int(time.time()) % 10000000
    sufijo = indice + 1
    while True:
        candidato = int(f"780{base_ts:07d}{sufijo % 100:02d}")
        if candidato not in codigos_existentes and 0 < candidato <= 999999999999999:
            codigos_existentes.add(candidato)
            return candidato
        sufijo += 1
        if sufijo > 99:
            base_ts = (base_ts + 1) % 10000000


def _validar_solicitud_ia(request):
    """Verifica interruptor maestro, disponibilidad de motor IA e imagen base64."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT valor FROM configuracion_sistema WHERE clave = 'IA_DIGITALIZACION_ACTIVA';")
            row = cursor.fetchone()
            if row and row[0].lower() != 'true':
                return None, None, Response(
                    {"detail": "El servicio de digitalización con IA está desactivado."},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE
                )
    except Exception:
        pass

    if not ExtractorDocumentos:
        return None, None, Response(
            {"detail": "El módulo de digitalización IA no está disponible en el servidor."},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )

    imagen_b64 = request.data.get('imagen_b64')
    if not imagen_b64:
        return None, None, Response(
            {"detail": "No se proporcionó la imagen en formato base64."},
            status=status.HTTP_400_BAD_REQUEST
        )

    if "," in imagen_b64:
        imagen_b64 = imagen_b64.split(",", 1)[1]

    motor_seleccionado = request.data.get('motor', 'auto')
    return imagen_b64, motor_seleccionado, None


class DigitalizarDocumentoView(APIView):
    """
    Endpoint: POST /api/digitalizacion/analizar/
    Acceso: Requiere autenticación JWT activa.
    
    Flujo de trabajo:
    1. Recibe la imagen capturada (cámara del celular o archivo) en formato base64.
    2. Envía la imagen al modelo de visión artificial (Gemini Cloud u Ollama local).
    3. Normaliza moneda chilena (CLP), cantidades, descripciones y descuentos por ítem.
    4. Cruza el RUT del emisor con la tabla 'proveedor' de Django para saber si ya existe.
    5. Cruza cada producto detectado con la tabla 'articulo' del catálogo para sugerir el ID correspondiente.
    6. Retorna un objeto JSON estructurado listo para ser revisado o cargado al formulario de compras.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, *args, **kwargs):
        imagen_b64, motor_seleccionado, err_resp = _validar_solicitud_ia(request)
        if err_resp:
            return err_resp

        # Procesamiento mediante visión artificial (Gemini Cloud o Ollama Local)
        try:
            extractor = ExtractorDocumentos()
            resultado = extractor.procesar_imagen_base64(imagen_b64, motor_preferido=motor_seleccionado)
        except Exception as e:
            return Response(
                {"detail": f"Error al procesar la imagen con el motor de IA ({motor_seleccionado}): {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        # Enlace con la base de datos de Proveedores de Django
        prov_data = resultado.get("proveedor", {})
        rut_prov = prov_data.get("rut", "")
        rut_limpio = limpiar_rut(rut_prov) if rut_prov else ""

        prov_db = None
        if rut_limpio:
            for prov in Proveedor.objects.all():
                if limpiar_rut(prov.rut) == rut_limpio:
                    prov_db = prov
                    break

        if prov_db:
            resultado["proveedor"]["existe_db"] = True
            resultado["proveedor"]["id_proveedor"] = prov_db.id_proveedor
            resultado["proveedor"]["razon_social"] = prov_db.razon_social
            resultado["proveedor"]["direccion"] = prov_db.direccion
            resultado["proveedor"]["ciudad"] = prov_db.ciudad
            resultado["proveedor"]["comuna"] = prov_db.comuna
        else:
            resultado["proveedor"]["existe_db"] = False
            resultado["proveedor"]["id_proveedor"] = None

        # Enlace con la base de datos de Artículos del Catálogo
        articulos_db = list(Articulo.objects.all())
        for item in resultado.get("items", []):
            cod_extraido = str(item.get("codigo", "") or "").strip().lower()
            desc_extraida = str(item.get("descripcion", "") or "").strip().lower()

            art_encontrado = None
            if cod_extraido:
                art_encontrado = next(
                    (a for a in articulos_db if str(getattr(a, 'codigo_barra', '') or getattr(a, 'codigo_interno', '')).lower() == cod_extraido),
                    None
                )
            if not art_encontrado and desc_extraida:
                art_encontrado = next(
                    (a for a in articulos_db if a.nombre and (a.nombre.lower() in desc_extraida or desc_extraida in a.nombre.lower())),
                    None
                )

            if art_encontrado:
                item["id_articulo"] = art_encontrado.id_articulo
                item["articulo_nombre_db"] = art_encontrado.nombre
                item["stock_actual"] = art_encontrado.stock_disponible
                item["existe_db"] = True
            else:
                item["id_articulo"] = None
                item["existe_db"] = False

        return Response(resultado, status=status.HTTP_200_OK)


class DigitalizarMaterialView(APIView):
    """
    Endpoint: POST /api/digitalizacion/analizar-material/
    Acceso: Solo Administración y Encargado de Bodega.

    Extrae fichas técnicas de materiales desde fotografías (etiquetas, códigos de barra,
    fichas técnicas o listas/guías) ajustándose a categorías y unidades reales del catálogo
    y forzando stock_disponible, stock_comprometido y precio en 0.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, *args, **kwargs):
        rol_usuario = getattr(getattr(request.user, 'id_rol', None), 'nombre', None)
        if rol_usuario not in (Rol.ADMIN, Rol.BODEGA):
            registrar_denegacion(request, "Digitalización IA de Materiales")
            return Response(
                {"detail": "Solo Administración o Encargado de Bodega pueden digitalizar fichas de materiales."},
                status=status.HTTP_403_FORBIDDEN
            )

        imagen_b64, motor_seleccionado, err_resp = _validar_solicitud_ia(request)
        if err_resp:
            return err_resp

        categorias_db = list(Categoria.objects.all().order_by('nombre'))
        unidades_db = list(UnidadMedida.objects.all().order_by('nombre'))
        articulos_db = list(Articulo.objects.all())

        try:
            extractor = ExtractorDocumentos()
            resultado = extractor.procesar_material_base64(
                imagen_b64,
                motor_preferido=motor_seleccionado,
                categorias_disponibles=[c.nombre for c in categorias_db],
                unidades_disponibles=[u.nombre for u in unidades_db],
            )
        except Exception as e:
            return Response(
                {"detail": f"Error al analizar la imagen del material con IA ({motor_seleccionado}): {str(e)}"},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

        codigos_usados = {int(a.codigo_barra) for a in articulos_db if a.codigo_barra}
        articulos_por_codigo = {int(a.codigo_barra): a for a in articulos_db if a.codigo_barra}

        materiales_salida = []
        for idx, mat in enumerate(resultado.get("materiales", [])):
            nombre_limpio = _sanitizar_texto_catalogo(mat.get("nombre"), min_len=3, max_len=100, respaldo='')
            if not nombre_limpio:
                continue

            ubicacion_limpia = _sanitizar_texto_catalogo(
                mat.get("ubicacion_sugerida"),
                min_len=2,
                max_len=80,
                respaldo='Bodega Central'
            )

            cod_digitos = re.sub(r'\D', '', str(mat.get("codigo_barra") or ""))[:15]
            cod_num = int(cod_digitos) if cod_digitos and int(cod_digitos) > 0 else None

            # Buscar coincidencia en catálogo por código exacto o nombre normalizado
            art_existente = articulos_por_codigo.get(cod_num) if cod_num else None
            if not art_existente:
                nom_norm = _normalizar_clave(nombre_limpio)
                for art in articulos_db:
                    art_norm = _normalizar_clave(art.nombre)
                    if art_norm == nom_norm or (
                        len(nom_norm) >= 6 and len(art_norm) >= 6
                        and (art_norm in nom_norm or nom_norm in art_norm)
                    ):
                        art_existente = art
                        break

            # Si no venía código numérico válido, o choca con otro ítem en lote sin ser el duplicado detectado
            if not cod_num or (cod_num in codigos_usados and (not art_existente or art_existente.codigo_barra != cod_num)):
                codigo_final = _generar_codigo_unico(codigos_usados, idx)
                codigo_generado = True
            else:
                codigo_final = cod_num
                codigos_usados.add(codigo_final)
                codigo_generado = False

            cat_obj = _resolver_categoria(mat.get("categoria_sugerida", ""), nombre_limpio, categorias_db)
            uni_obj = _resolver_unidad(mat.get("unidad_sugerida", ""), nombre_limpio, unidades_db)

            try:
                minimo_raw = int(float(mat.get("stock_minimo_sugerido") or 5))
            except (ValueError, TypeError):
                minimo_raw = 5
            stock_minimo = max(1, min(minimo_raw, 1000))

            materiales_salida.append({
                "codigo_barra": str(codigo_final),
                "codigo_generado": codigo_generado,
                "nombre": nombre_limpio,
                "id_categoria": cat_obj.id_categoria if cat_obj else None,
                "categoria_nombre": cat_obj.nombre if cat_obj else '',
                "id_unidad_medida": uni_obj.id_unidad_medida if uni_obj else None,
                "unidad_nombre": uni_obj.nombre if uni_obj else '',
                "unidad_sugerida": mat.get("unidad_sugerida", ""),
                "ubicacion": ubicacion_limpia,
                "stock_minimo": stock_minimo,
                "stock_disponible": 0,
                "stock_comprometido": 0,
                "precio": 0,
                "existe_db": bool(art_existente),
                "id_articulo_existente": art_existente.id_articulo if art_existente else None,
                "articulo_existente_nombre": art_existente.nombre if art_existente else None,
                "articulo_existente_codigo": str(art_existente.codigo_barra) if art_existente else None,
            })

        if not materiales_salida:
            return Response(
                {"detail": "La IA no pudo identificar un material legible en la imagen. Intente con una foto más nítida de la etiqueta o ficha."},
                status=status.HTTP_422_UNPROCESSABLE_ENTITY
            )

        return Response(
            {
                "motor_ia": resultado.get("motor_ia", motor_seleccionado),
                "materiales": materiales_salida,
            },
            status=status.HTTP_200_OK
        )
