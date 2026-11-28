"""
Script de Control Maestro de la IA para FYAG SpA.
Permite activar o desactivar la digitalización con IA para todo el sistema en tiempo real.

Uso:
  python toggle_ia.py on     -> Activa la IA
  python toggle_ia.py off    -> Desactiva la IA
  python toggle_ia.py status -> Muestra el estado actual
"""

import os
import sys
import django

# Inicializar Django
backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "backend"))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config_core.settings')
django.setup()

from django.db import connection

def asegurar_tabla_existe():
    """Crea la tabla automaticamente si aun no existe en el motor actual (SQLite o PostgreSQL)."""
    with connection.cursor() as cursor:
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS configuracion_sistema (
                clave VARCHAR(50) PRIMARY KEY,
                valor VARCHAR(255) NOT NULL,
                descripcion VARCHAR(255)
            );
        """)

def obtener_estado():
    asegurar_tabla_existe()
    with connection.cursor() as cursor:
        cursor.execute("SELECT valor FROM configuracion_sistema WHERE clave = 'IA_DIGITALIZACION_ACTIVA';")
        row = cursor.fetchone()
        if row:
            return row[0].lower() == 'true'
        return True

def cambiar_estado(activo: bool):
    asegurar_tabla_existe()
    valor_str = 'true' if activo else 'false'
    with connection.cursor() as cursor:
        cursor.execute("""
            INSERT INTO configuracion_sistema (clave, valor, descripcion)
            VALUES ('IA_DIGITALIZACION_ACTIVA', %s, 'Indica si el servicio de IA esta activado')
            ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor;
        """, [valor_str])
    print(f"\n[OK] El servicio de digitalizacion con IA ahora esta: {'ACTIVADO' if activo else 'DESACTIVADO'}.\n")

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("\nUso del comando:")
        print("  python toggle_ia.py on      (Para activar la IA)")
        print("  python toggle_ia.py off     (Para desactivar la IA)")
        print("  python toggle_ia.py status  (Para ver el estado actual)\n")
        estado_actual = obtener_estado()
        print(f"Estado actual: {'ACTIVADO' if estado_actual else 'DESACTIVADO'}\n")
        sys.exit(0)

    arg = sys.argv[1].strip().lower()
    if arg in ['on', 'activar', '1', 'true']:
        cambiar_estado(True)
    elif arg in ['off', 'desactivar', '0', 'false']:
        cambiar_estado(False)
    elif arg in ['status', 'estado']:
        estado_actual = obtener_estado()
        print(f"\nEstado actual: {'ACTIVADO' if estado_actual else 'DESACTIVADO'}\n")
    else:
        print(f"\nOpcion no reconocida: '{arg}'. Usa 'on', 'off' o 'status'.\n")
