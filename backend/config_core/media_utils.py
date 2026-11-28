import os
import time
import base64
from django.conf import settings


def guardar_imagen_respaldo_instancia(instancia, imagen_data, subcarpeta, prefijo, identificador=None):
    """
    Persiste una imagen de respaldo en disco bajo MEDIA_ROOT/<subcarpeta>/ o conserva
    una ruta /media/ o URL http(s) ya existente, actualizando instancia.imagen_respaldo.
    """
    if imagen_data is None:
        return

    texto = str(imagen_data).strip()
    if not texto:
        if getattr(instancia, 'imagen_respaldo', None):
            instancia.imagen_respaldo = ''
            instancia.save(update_fields=['imagen_respaldo'])
        return

    # Evita path traversal y conserva URLs/rutas de medios ya guardadas en el servidor
    if (texto.startswith('/media/') and '..' not in texto) or texto.startswith('http://') or texto.startswith('https://'):
        instancia.imagen_respaldo = texto
        instancia.save(update_fields=['imagen_respaldo'])
        return

    try:
        if ',' in texto:
            texto = texto.split(',', 1)[1]
        img_bytes = base64.b64decode(texto)
        if not img_bytes:
            return
        dir_destino = os.path.join(settings.MEDIA_ROOT, subcarpeta)
        os.makedirs(dir_destino, exist_ok=True)
        id_seguro = identificador if identificador is not None else instancia.pk
        nombre_archivo = f"{prefijo}_{id_seguro}_{int(time.time())}.jpg"
        ruta_disco = os.path.join(dir_destino, nombre_archivo)
        with open(ruta_disco, 'wb') as archivo_img:
            archivo_img.write(img_bytes)
        instancia.imagen_respaldo = f"{settings.MEDIA_URL}{subcarpeta}/{nombre_archivo}"
        instancia.save(update_fields=['imagen_respaldo'])
    except Exception as exc_img:
        print(f"[Aviso] No fue posible guardar la imagen de respaldo en disco ({prefijo}): {exc_img}")
