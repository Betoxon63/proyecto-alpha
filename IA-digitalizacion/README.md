# Módulo de Inteligencia Artificial: Digitalización de Documentos (Motor Híbrido)

Este módulo alberga el **motor central de procesamiento de visión artificial** para el sistema ERP de **FYAG SpA**, permitiendo digitalizar automáticamente Guías de Despacho del SII y Facturas de compra en papel mediante una arquitectura híbrida de alta disponibilidad:

1. **Google Gemini (Cloud Vision - `gemini-3.1-flash-lite-preview` / `gemini-3-flash-preview` / `gemini-3.8-flash`)**: Motor principal en la nube a través de la API oficial de Google AI Studio (500 solicitudes/día en Free Tier). Proporciona digitalización instantánea en pocos segundos con máxima precisión sin requerir GPU local.
2. **Ollama Local (Edge Vision - `qwen2.5vl:3b`)**: Motor de respaldo local para funcionamiento 100% offline ante eventuales cortes de conexión a internet en obra o bodega.

---

## 📁 Estructura del Módulo

* **`extractor.py`**:
  * Motor central híbrido de extracción en formato JSON estricto.
  * Conmutación inteligente: Detecta si `GEMINI_API_KEY` está presente en las variables de entorno (`backend/.env`). Si está disponible, procesa con Google Gemini; si hay falla de red o cuota, conmuta automáticamente a Ollama local.
  * Normalización y escalado balanceado de resolución para óptimo rendimiento.
  * Soporte para moneda chilena (CLP), cantidades, precios unitarios y descuentos por línea de ítem (% y monto).
  * Formateo y sanitización de RUT chileno con dígito verificador.
  * Validación automática con la base de datos de Django en PostgreSQL Supabase o SQLite local (`proveedor` y `catalogo_inventario.Articulo`).
  * Es consumido directamente por el backend de Django en `backend/compras_entidades/views_digitalizacion.py`.

* **`ejemplos_reales/`**:
  * `guia_cordillera.png`: Guía de Despacho Electrónica chilena oficial del SII (Distribuidora Cordillera SpA) de alta resolución, con 5 materiales de construcción, línea de descuento (5%) y desglose de IVA/totales.
  * `guia_besalco.png`: Soporte de entrega de insumos mineros y repuestos.
  * Sirven como dataset de pruebas y demostración para evaluaciones académicas y defensas de título.

---

## 🚀 Requisitos y Configuración

### 1. Motor Google Gemini (Recomendado)
Agrega tu clave API en el archivo `backend/.env`:
```env
GEMINI_API_KEY=tu_api_key_aqui
```
*No requiere dependencias pesadas adicionales ni tarjeta de crédito; utiliza el Free Tier de Google AI Studio.*

### 2. Motor de Respaldo Ollama Local (Opcional para modo offline)
Si deseas soporte offline, ejecuta Ollama en segundo plano:
```bash
ollama run qwen2.5vl:3b
```

---

## 💻 Integración en el Sistema Principal
* **Backend (Django):** El endpoint `POST /api/digitalizacion/analizar/` recibe la imagen en Base64 desde el frontend, ejecuta `ExtractorDocumentos` y cruza los datos con las tablas `proveedor` y `Articulo`.
* **Frontend (React):** Desde la sección *Compras y Facturación*, el botón **`Digitalizar Documento con IA`** permite capturar fotos con la cámara del celular/tablet o cargar archivos, abriendo el modal interactivo de revisión con el indicador del motor de IA utilizado (`Google Gemini` u `Ollama Local`).
