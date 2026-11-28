// Utilidades compartidas para digitalización documental con IA y visualización de respaldos.

// Optimiza y redimensiona una imagen en el cliente antes de enviarla al backend de IA.
export const optimizarImagenParaIA = (file) => {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let w = img.width;
                let h = img.height;
                const maxDim = 1600;
                if (w > maxDim || h > maxDim) {
                    if (w > h) {
                        h = Math.round((h * maxDim) / w);
                        w = maxDim;
                    } else {
                        w = Math.round((w * maxDim) / h);
                        h = maxDim;
                    }
                }
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.88));
            };
            img.onerror = () => resolve(e.target.result);
            img.src = e.target.result;
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
    });
};

// Resuelve la URL absoluta del respaldo escaneado guardado en Django MEDIA_URL.
export const obtenerUrlMedia = (ruta) => {
    if (!ruta) return '';
    if (ruta.startsWith('http://') || ruta.startsWith('https://') || ruta.startsWith('data:')) {
        return ruta;
    }
    const backendRoot = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000/api').replace(/\/api\/?$/, '');
    return `${backendRoot}${ruta.startsWith('/') ? '' : '/'}${ruta}`;
};

// Normaliza texto sin tildes para comparar nombres de categorías y unidades.
const normalizarTextoComparacion = (txt) =>
    String(txt || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

const GRUPOS_UNIDADES_CL = [
    ['un', 'und', 'unid', 'unidad', 'unidades', 'pza', 'pieza', 'piezas', 'c/u', 'cu'],
    ['saco', 'sacos', 'bolsa', 'bolsas'],
    ['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'],
    ['m', 'mt', 'mts', 'metro', 'metros', 'ml'],
    ['cj', 'caja', 'cajas'],
    ['l', 'lt', 'lts', 'litro', 'litros', 'gl', 'galon', 'galones'],
    ['tira', 'tiras', 'barra', 'barras'],
    ['pl', 'plancha', 'planchas', 'hoja', 'hojas', 'tablero', 'tableros'],
    ['rollo', 'rollos', 'rl'],
    ['par', 'pares'],
    ['jgo', 'juego', 'juegos', 'kit', 'set'],
    ['m2', 'mt2'],
    ['m3', 'mt3'],
];

// Limpia caracteres no permitidos por validar_texto del backend y respeta topes de longitud.
export const sanitizarTextoCatalogo = (
    texto,
    minLen = 3,
    maxLen = 100,
    respaldo = 'Material Digitalizado'
) => {
    const base = String(texto || '')
        .replace(/×/g, 'x')
        .replace(/%/g, ' pct')
        .replace(/;/g, ',')
        .replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s\-\.\,\/\_\(\)\°\"\'\#\&\|\:]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen)
        .trim();
    return base.length >= minLen ? base : respaldo;
};

// Convierte fechas DD/MM/YYYY o DD-MM-YYYY a YYYY-MM-DD para inputs HTML de fecha.
export const normalizarFechaISO = (fechaTxt, fechaDefecto = null) => {
    const s = String(fechaTxt || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = s.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})$/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    return fechaDefecto !== null ? fechaDefecto : s;
};

// Deduce la categoría existente del catálogo a partir de palabras clave en la descripción.
export const inferirCategoriaId = (descripcion, cats) => {
    if (!cats || cats.length === 0) return '';
    const desc = normalizarTextoComparacion(descripcion);
    if (/cemento|arido|hormig|yeso|cal\b/i.test(desc)) {
        const c = cats.find((x) => /cemento|arido|basico/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/fierro|acero|barra|estriad|perfil/i.test(desc)) {
        const c = cats.find((x) => /acero|fierro|metal/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/malla|acma|alambre/i.test(desc)) {
        const c = cats.find((x) => /malla|estructura/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/placa|osb|madera|pino|terciado|viga/i.test(desc)) {
        const c = cats.find((x) => /madera|tablero/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/clavo|tornillo|perno|tuerca|fijaci|ferreter/i.test(desc)) {
        const c = cats.find((x) => /fijaci|ferreter/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/pintura|esmalte|brocha|rodillo|terminaci/i.test(desc)) {
        const c = cats.find((x) => /terminaci|pintura/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/tubo|cobre|pvc|gasfiter|llave|valvula|fitting/i.test(desc)) {
        const c = cats.find((x) => /gasfiter|plomer|hidraulic/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    if (/cable|enchufe|interruptor|electric|ampolleta|foco/i.test(desc)) {
        const c = cats.find((x) => /electric/i.test(normalizarTextoComparacion(x.nombre)));
        if (c) return c.id_categoria;
    }
    const cBasico = cats.find((x) => /basico|general/i.test(normalizarTextoComparacion(x.nombre)));
    return cBasico ? cBasico.id_categoria : cats[0].id_categoria;
};

// Deduce la unidad de medida existente usando alias comunes chilenos.
export const inferirUnidadId = (unidadTexto, unis) => {
    if (!unis || unis.length === 0) return '';
    const uNorm = normalizarTextoComparacion(unidadTexto);
    if (uNorm) {
        const exactMatch = unis.find((u) => normalizarTextoComparacion(u.nombre) === uNorm);
        if (exactMatch) return exactMatch.id_unidad_medida;

        const grupoEncontrado = GRUPOS_UNIDADES_CL.find((g) => g.includes(uNorm));
        if (grupoEncontrado) {
            const aliasMatch = unis.find((u) => grupoEncontrado.includes(normalizarTextoComparacion(u.nombre)));
            if (aliasMatch) return aliasMatch.id_unidad_medida;
        }

        const partialMatch = unis.find((u) => {
            const n = normalizarTextoComparacion(u.nombre);
            return n && (uNorm.includes(n) || n.includes(uNorm));
        });
        if (partialMatch) return partialMatch.id_unidad_medida;
    }
    const uUn = unis.find((u) => ['un', 'unidad', 'unidades', 'und'].includes(normalizarTextoComparacion(u.nombre)));
    return uUn ? uUn.id_unidad_medida : unis[0].id_unidad_medida;
};
