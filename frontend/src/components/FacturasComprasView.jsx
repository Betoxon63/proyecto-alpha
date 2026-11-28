/**
 * Componente: FacturasComprasView
 * 
 * Propósito:
 * Gestiona el formulario principal de recepción de compras y abastecimiento de bodega.
 * Permite registrar facturas y guías de despacho tanto de forma manual como mediante
 * digitalización inteligente con Inteligencia Artificial (Ollama).
 * 
 * Funcionalidades clave:
 * 1. Recepción Multi-producto: Permite ingresar facturas con múltiples materiales simultáneamente.
 * 2. Cálculo Financiero Avanzado:
 *    - Descuentos por línea de producto (% individual por material).
 *    - Hasta 3 descuentos comerciales sucesivos pactados con el proveedor (D1, D2, D3).
 *    - Desglose transparente de Subtotal Bruto, Descuentos de Línea, Neto, IVA (19%) y Total Factura.
 * 3. Digitalización con IA: Botón integrado con soporte para cámara móvil ('capture="environment"')
 *    que analiza el documento y abre el modal de revisión interactivo.
 * 4. Precarga Externa: Acepta 'datosPrecargadosIA' enviados desde la cabecera global de ComprasView.
 */

import React, { useState, useEffect, useRef } from 'react';
import { Receipt, Plus, Calculator, CheckCircle, Sparkles, Trash2, Eye, X, ClipboardList, Upload, FileText } from 'lucide-react';
import { obtenerProveedores, obtenerArticulos, obtenerCategorias } from '../services_api/inventarioService';
import { obtenerUsuarioActual } from '../services_api/authService';
import { formatearRutVisual } from '../pages/GestionUsuariosView';
import { normalizarFechaISO, optimizarImagenParaIA, obtenerUrlMedia } from '../utils/imagenIA';
import '../styles/FacturasComprasView.css';

const obtenerFechaHoyISO = () => new Date().toLocaleDateString('en-CA');

export default function FacturasComprasView({
    usuario: usuarioProp = null,           // Usuario conectado para adaptar flujo Finanzas vs Admin
    proveedores: provProp = null,           // Lista de proveedores precargados desde el componente padre
    articulos: artProp = null,               // Catálogo de artículos disponibles en inventario
    categorias: catProp = null,              // Categorías de materiales disponibles
    unidades: uniProp = null,                // Unidades de medida disponibles
    solicitudesPendientes = [],              // Solicitudes de reposición pendientes para vincular automáticamente
    onRegistrarFactura,                      // Función callback para persistir la factura en el backend
    onNuevoProveedor = null,                 // Callback para abrir el modal de registrar proveedor si es nuevo
    datosPrecargadosIA = null,               // Datos derivados desde el botón de IA global de ComprasView
    onLimpiarDatosPrecargados = null        // Limpia el estado de datos precargados una vez aplicados
}) {
    const sesion = usuarioProp || obtenerUsuarioActual();
    const esFinanzas = sesion?.rol === 'encargado_finanza';

    // Estados principales del formulario
    const [proveedores, setProveedores] = useState(provProp || []);
    const [articulos, setArticulos] = useState(artProp || []);
    const [categorias, setCategorias] = useState(catProp || []);
    const [proveedorId, setProveedorId] = useState('');
    const [numeroFactura, setNumeroFactura] = useState('');
    const [fechaIngreso, setFechaIngreso] = useState(obtenerFechaHoyISO());

    // Lista dinámica multi-producto (cada elemento representa una fila de material)
    const [itemsFactura, setItemsFactura] = useState([
        { id_temporal: 1, articuloId: '', cantidad: 1, precioUnitario: 10000, descuentoPorcentaje: 0 }
    ]);

    // Descuentos comerciales globales sucesivos con el proveedor
    const [d1, setD1] = useState(0);
    const [d2, setD2] = useState(0);
    const [d3, setD3] = useState(0);
    const [successMsg, setSuccessMsg] = useState(null);
    const [errorMsg, setErrorMsg] = useState('');
    const [bannerIAPrecargado, setBannerIAPrecargado] = useState(null);
    const [imagenRespaldo, setImagenRespaldo] = useState('');
    const [modalRespaldoAbierto, setModalRespaldoAbierto] = useState(false);
    const inputRespaldoManualRef = useRef(null);

    // Permite adjuntar una imagen de factura manualmente sin usar el motor IA.
    const handleAdjuntarRespaldoManual = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const b64 = await optimizarImagenParaIA(file);
        if (b64) setImagenRespaldo(b64);
        e.target.value = '';
    };

    /**
     * Carga inicial o sincronización de proveedores, artículos y categorías desde la API
     */
    const cargarDatos = async () => {
        if (provProp && artProp) {
            setProveedores(provProp);
            setArticulos(artProp);
            if (catProp) setCategorias(catProp);
            if (provProp.length > 0 && !provProp.some((p) => String(p.id_proveedor || p.id) === String(proveedorId))) {
                setProveedorId(provProp[0].id_proveedor || provProp[0].id);
            }
            if (artProp.length > 0 && itemsFactura.length === 1 && !itemsFactura[0].articuloId && !numeroFactura && !itemsFactura[0].descripcionOriginal) {
                setItemsFactura([{ ...itemsFactura[0], articuloId: artProp[0].id_articulo || artProp[0].id }]);
            }
            return;
        }

        try {
            const [resProv, resArt, resCat] = await Promise.all([
                obtenerProveedores(), 
                obtenerArticulos(),
                obtenerCategorias().catch(() => ({ data: [] }))
            ]);
            setProveedores(resProv.data);
            setArticulos(resArt.data);
            setCategorias(resCat.data || []);
            if (resProv.data.length > 0 && !proveedorId) setProveedorId(resProv.data[0].id_proveedor);
            if (resArt.data.length > 0 && itemsFactura.length === 1 && !itemsFactura[0].articuloId && !numeroFactura && !itemsFactura[0].descripcionOriginal) {
                setItemsFactura([{ ...itemsFactura[0], articuloId: resArt.data[0].id_articulo }]);
            }
        } catch {
            setErrorMsg('No se pudieron cargar los proveedores o materiales.');
        }
    };

    useEffect(() => {
        cargarDatos();
    }, [provProp, artProp, catProp]);

    /**
     * Si ComprasView envía datos de una digitalización global, los aplica automáticamente
     */
    useEffect(() => {
        if (datosPrecargadosIA) {
            aplicarDatosIA(datosPrecargadosIA);
            if (onLimpiarDatosPrecargados) onLimpiarDatosPrecargados();
        }
    }, [datosPrecargadosIA]);

    /**
     * Actualiza el valor de una celda específica en una fila de material
     */
    const handleActualizarItem = (index, campo, valor) => {
        setItemsFactura(prev => {
            const copia = [...prev];
            copia[index] = { ...copia[index], [campo]: valor };
            return copia;
        });
    };

    /**
     * Añade una nueva fila de material a la factura
     */
    const handleAgregarItem = () => {
        const primerArtId = articulos.length > 0 ? (articulos[0].id_articulo || articulos[0].id) : '';
        setItemsFactura(prev => [
            ...prev,
            { id_temporal: Date.now(), articuloId: primerArtId, cantidad: 1, precioUnitario: 10000, descuentoPorcentaje: 0 }
        ]);
    };

    /**
     * Elimina una fila de material (mantiene siempre al menos una)
     */
    const handleEliminarItem = (index) => {
        if (itemsFactura.length <= 1) return;
        setItemsFactura(prev => prev.filter((_, i) => i !== index));
    };

    // Cálculos matemáticos y tributarios
    // 1. Subtotal Bruto antes de cualquier descuento
    const subtotalBruto = itemsFactura.reduce((acc, it) => acc + (Number(it.cantidad) * Number(it.precioUnitario)), 0);

    // 2. Suma de los descuentos individuales por línea de producto
    const totalDescuentosLinea = itemsFactura.reduce((acc, it) => {
        const cant = Number(it.cantidad) || 0;
        const pu = Number(it.precioUnitario) || 0;
        const desc = Number(it.descuentoPorcentaje) || 0;
        return acc + Math.round((cant * pu) * (desc / 100));
    }, 0);

    // 3. Subtotal con descuento de línea aplicado
    const subtotalConDescLinea = subtotalBruto - totalDescuentosLinea;

    // 4. Descuentos comerciales globales sucesivos (D1, D2, D3)
    const paso1 = subtotalConDescLinea * (1 - Number(d1) / 100);
    const paso2 = paso1 * (1 - Number(d2) / 100);
    const neto = Math.round(paso2 * (1 - Number(d3) / 100));

    // 5. IVA (19% en Chile) y Total General a Pagar
    const iva = Math.round(neto * 0.19);
    const total = neto + iva;

    /**
     * Inyecta los datos validados del modal de IA directamente en los campos del formulario
     */
    const aplicarDatosIA = (datosConfirmados) => {
        // 1. Asignar el proveedor detectado asegurando su presencia en el listado
        const provData = datosConfirmados.proveedor;
        if (provData?.id_proveedor) {
            setProveedores(prev => {
                const idProv = String(provData.id_proveedor || provData.id);
                if (!prev.some(p => String(p.id_proveedor || p.id) === idProv)) {
                    return [provData, ...prev];
                }
                return prev;
            });
            setProveedorId(provData.id_proveedor);
        } else if (provData?.rut) {
            const rutLimpio = String(provData.rut).replace(/[^0-9kK]/g, '').toUpperCase();
            const provExistente = proveedores.find(p => {
                const pRut = String(p.rut).replace(/[^0-9kK]/g, '').toUpperCase();
                return pRut.includes(rutLimpio) || rutLimpio.includes(pRut);
            });
            if (provExistente) {
                setProveedorId(provExistente.id_proveedor || provExistente.id);
            }
        }

        // 2. Asignar número de folio (solo dígitos) y fecha de emisión
        if (datosConfirmados.numero_documento) {
            const folioLimpio = String(datosConfirmados.numero_documento).replace(/\D/g, '').slice(0, 10);
            if (folioLimpio) setNumeroFactura(folioLimpio);
        }
        if (datosConfirmados.fecha) {
            setFechaIngreso(normalizarFechaISO(datosConfirmados.fecha, obtenerFechaHoyISO()));
        }

        // 3. Asignar lista completa de materiales extraídos con sus descuentos
        if (datosConfirmados.items && datosConfirmados.items.length > 0) {
            const nuevosItems = datosConfirmados.items.map((it, idx) => {
                let artIdAsignado = it.id_articulo;
                if (!artIdAsignado || artIdAsignado === 'NUEVO') {
                    const descLimpia = (it.descripcion || '').toLowerCase();
                    const coincidente = articulos.find(a => 
                        a.nombre && (a.nombre.toLowerCase().includes(descLimpia) || descLimpia.includes(a.nombre.toLowerCase()))
                    );
                    artIdAsignado = coincidente ? (coincidente.id_articulo || coincidente.id) : (articulos[0]?.id_articulo || '');
                }

                return {
                    id_temporal: idx + 1,
                    articuloId: artIdAsignado,
                    cantidad: Number(it.cantidad) || 1,
                    precioUnitario: Number(it.precio_unitario) || 0,
                    descuentoPorcentaje: Number(it.descuento_porcentaje) || 0,
                    descripcionOriginal: it.descripcion
                };
            });
            setItemsFactura(nuevosItems);
        }

        // Guardar el respaldo de imagen si viene desde la digitalización
        if (datosConfirmados.imagen_respaldo) {
            setImagenRespaldo(datosConfirmados.imagen_respaldo);
        }

        // Mensaje de éxito de precarga para guiar al usuario
        setBannerIAPrecargado({
            proveedor: provData?.razon_social || 'Proveedor Detectado',
            folio: datosConfirmados.numero_documento || 'Sin folio',
            totalItems: (datosConfirmados.items || []).length,
            tieneRespaldo: !!datosConfirmados.imagen_respaldo
        });
        setSuccessMsg(null);
        setErrorMsg('');
    };

    /**
     * Envía la factura con todos sus productos al backend para guardado definitivo y aumento de stock
     */
    const handleSubmit = async (e) => {
        e.preventDefault();
        setErrorMsg('');

        const provObj = proveedores.find((p) => String(p.id_proveedor || p.id) === String(proveedorId));
        if (!provObj) {
            setErrorMsg('Debe seleccionar un proveedor válido.');
            return;
        }

        const nroLimpio = String(numeroFactura).replace(/\D/g, '').slice(0, 10);
        if (!nroLimpio || Number(nroLimpio) <= 0) {
            setErrorMsg('Ingrese un número de factura válido (solo números positivos).');
            return;
        }

        // Validar que cada ítem tenga artículo asignado, cantidad y precio válidos
        for (let i = 0; i < itemsFactura.length; i++) {
            const it = itemsFactura[i];
            const artObj = articulos.find((a) => String(a.id_articulo || a.id) === String(it.articuloId));
            if (!artObj) {
                setErrorMsg(`En la fila #${i + 1} debe seleccionar un material del catálogo.`);
                return;
            }
            if (Number(it.cantidad) <= 0 || Number(it.cantidad) > 1000000) {
                setErrorMsg(`En la fila #${i + 1} la cantidad debe estar entre 1 y 1.000.000.`);
                return;
            }
            if (Number(it.precioUnitario) <= 0 || Number(it.precioUnitario) > 999999999) {
                setErrorMsg(`En la fila #${i + 1} el precio unitario debe ser mayor a $0.`);
                return;
            }
            const descItem = Number(it.descuentoPorcentaje || 0);
            if (descItem < 0 || descItem > 99) {
                setErrorMsg(`En la fila #${i + 1} el descuento de línea debe estar entre 0% y 99%.`);
                return;
            }
        }

        const resumenDescuentos = [d1, d2, d3].filter((d) => Number(d) > 0).map((d) => `${d}%`).join(' + ');
        const textoMotivo = `Recepción Factura FAC-${nroLimpio} - ${provObj.razon_social}${resumenDescuentos ? ` (Desc. Global ${resumenDescuentos})` : ''}`;

        const primerArt = articulos.find(a => String(a.id_articulo || a.id) === String(itemsFactura[0].articuloId));

        // Estructura completa de la factura para la API
        const payloadFactura = {
            id_factura: nroLimpio,
            numero_documento: Number(nroLimpio) || 0,
            fecha_ingreso: fechaIngreso || obtenerFechaHoyISO(),
            id_proveedor: provObj.id_proveedor,
            proveedor: provObj.razon_social,
            d1: Number(d1) || 0,
            d2: Number(d2) || 0,
            d3: Number(d3) || 0,
            // Retrocompatibilidad con la API existente
            articulo_id: primerArt?.id_articulo,
            articulo_nombre: primerArt?.nombre,
            cantidad: Number(itemsFactura[0].cantidad),
            precio_unitario: Number(itemsFactura[0].precioUnitario),
            // Detalles multi-producto completos vinculando solicitudes pendientes coincidentes
            detalles: itemsFactura.map(it => {
                const solMatch = solicitudesPendientes.find(
                    (s) => String(s.id_articulo) === String(it.articuloId) && s.estado === 'Pendiente'
                );
                return {
                    id_articulo: it.articuloId,
                    cantidad: Number(it.cantidad),
                    precio_unitario: Number(it.precioUnitario),
                    descuento_porcentaje: Number(it.descuentoPorcentaje) || 0,
                    id_solicitud: solMatch ? solMatch.id_solicitud : null,
                };
            }),
            neto,
            iva,
            total,
            documento: `FAC-${nroLimpio}`,
            motivo: textoMotivo,
            imagen_respaldo: imagenRespaldo || '',
        };

        const resumenEnvio = {
            folio: `FAC-${nroLimpio}`,
            totalProductos: itemsFactura.length,
            neto,
        };

        try {
            let dataResp = {};
            if (onRegistrarFactura) {
                dataResp = (await onRegistrarFactura(payloadFactura)) || {};
            } else {
                setErrorMsg('No se ha configurado el controlador de registro de facturas.');
                return;
            }

            setSuccessMsg({
                ...resumenEnvio,
                pendienteRecepcion: Boolean(dataResp.pendiente_recepcion ?? esFinanzas),
                solicitudes: dataResp.solicitudes_vinculadas || [],
            });
            setImagenRespaldo('');
            setBannerIAPrecargado(null);
            setNumeroFactura('');
            setFechaIngreso(obtenerFechaHoyISO());
            setD1(0);
            setD2(0);
            setD3(0);
            const primerArtId = articulos.length > 0 ? (articulos[0].id_articulo || articulos[0].id) : '';
            setItemsFactura([
                { id_temporal: 1, articuloId: primerArtId, cantidad: 1, precioUnitario: 10000, descuentoPorcentaje: 0 }
            ]);
            setTimeout(() => setSuccessMsg(null), 6000);
        } catch (err) {
            setErrorMsg(err?.message || 'No se pudo registrar la factura en el servidor.');
        }
    };

    return (
        <div className="facturas-container">
            {/* CABECERA CON BOTÓN DE DIGITALIZACIÓN IA */}
            <div className="facturas-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div className="facturas-icon-badge">
                        <Receipt size={22} />
                    </div>
                    <div>
                        <h2 className="facturas-title">Ingreso de Facturas y Guías de Compra</h2>
                        <p className="facturas-subtitle">
                            {esFinanzas
                                ? 'Registro financiero multi-producto con IA: vincula solicitudes de Bodega y deja la compra "En camino" para recepción física.'
                                : 'Recepción multi-producto con detección IA, descuentos de línea, descuentos comerciales y control de inventario.'}
                        </p>
                    </div>
                </div>
            </div>

            {errorMsg && <div className="alerta-error">{errorMsg}</div>}

            {bannerIAPrecargado && (
                <div style={{
                    background: '#f0fdf4', border: '1.5px solid #86efac', color: '#166534',
                    padding: '12px 16px', borderRadius: '10px', display: 'flex', alignItems: 'center',
                    justifyContent: 'space-between', gap: '10px', marginBottom: '14px'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <Sparkles size={18} color="#15803d" />
                        <span style={{ fontSize: '13.5px' }}>
                            <strong>Documento cargado con éxito:</strong> Proveedor <em>"{bannerIAPrecargado.proveedor}"</em> vinculado, Folio <em>N° {bannerIAPrecargado.folio}</em> y <strong>{bannerIAPrecargado.totalItems} productos</strong> listos en la tabla para ingresar a bodega.
                        </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {imagenRespaldo && (
                            <button
                                type="button"
                                onClick={() => setModalRespaldoAbierto(true)}
                                style={{
                                    background: '#15803d', color: '#ffffff', border: 'none',
                                    borderRadius: '6px', padding: '6px 12px', fontSize: '12px',
                                    fontWeight: 700, cursor: 'pointer', display: 'flex',
                                    alignItems: 'center', gap: '6px', boxShadow: '0 1px 2px rgba(0,0,0,0.1)'
                                }}
                                title="Ver escaneo del documento físico"
                            >
                                <Eye size={13} />
                                <span>Ver Respaldo Escaneado</span>
                            </button>
                        )}
                        <button 
                            type="button" 
                            onClick={() => setBannerIAPrecargado(null)} 
                            style={{ background: 'transparent', border: 'none', color: '#166534', cursor: 'pointer', fontWeight: 700, fontSize: '14px', padding: '4px' }}
                            title="Descartar aviso"
                        >
                            ✕
                        </button>
                    </div>
                </div>
            )}

            {successMsg && (
                <div className="facturas-success-alert">
                    <CheckCircle size={18} color="#10b981" />
                    <span>
                        {successMsg.pendienteRecepcion ? (
                            <>
                                <strong>Factura {successMsg.folio} registrada en Finanzas:</strong> Se procesaron {successMsg.totalProductos} productos por un neto de ${successMsg.neto.toLocaleString('es-CL')}.{' '}
                                Quedó en estado <strong>"En camino"</strong>{successMsg.solicitudes?.length ? ` (${successMsg.solicitudes.join(', ')})` : ''} para que Bodega confirme su llegada física.
                            </>
                        ) : (
                            <>
                                <strong>Factura {successMsg.folio} registrada con éxito:</strong> Se recibieron {successMsg.totalProductos} productos,
                                aumentando el stock en bodega por un valor neto de ${successMsg.neto.toLocaleString('es-CL')}.
                            </>
                        )}
                    </span>
                </div>
            )}

            {/* FORMULARIO PRINCIPAL */}
            <form onSubmit={handleSubmit} className="facturas-main-grid">
                
                {/* COLUMNA IZQUIERDA: PROVEEDOR, FOLIO Y TABLA DE MATERIALES */}
                <div className="facturas-left-column">
                    <div className="facturas-fields-stack">
                        
                        {/* DATOS DE CABECERA */}
                        <div className="facturas-grid-row-2">
                            <div>
                                <label className="facturas-label">Proveedor Emisor</label>
                                <select 
                                    value={proveedorId} 
                                    onChange={(e) => setProveedorId(e.target.value)} 
                                    className="facturas-select" 
                                    required
                                >
                                    {proveedores.length === 0 ? (
                                        <option value="">No hay proveedores registrados</option>
                                    ) : (
                                        proveedores.map((p) => {
                                            const idVal = p.id_proveedor || p.id;
                                            return (
                                                <option key={idVal} value={idVal}>
                                                    {p.razon_social} ({formatearRutVisual(p.rut)})
                                                </option>
                                            );
                                        })
                                    )}
                                </select>
                            </div>

                            <div>
                                <label className="facturas-label">N° Factura o Guía</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={10}
                                        value={numeroFactura}
                                        onChange={(e) => setNumeroFactura(e.target.value.replace(/\D/g, '').slice(0, 10))}
                                        className="facturas-input"
                                        placeholder="Ej: 1203"
                                        required
                                    />
                                    <input
                                        type="date"
                                        value={fechaIngreso}
                                        onChange={(e) => setFechaIngreso(e.target.value)}
                                        className="facturas-input"
                                        style={{ maxWidth: '150px' }}
                                        title="Fecha de emisión de la factura"
                                        required
                                    />
                                </div>
                            </div>
                        </div>

                        {/* TABLA DE MATERIALES MULTI-PRODUCTO */}
                        <div style={{ marginTop: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                <label className="facturas-label" style={{ margin: 0, fontWeight: 700 }}>
                                    Detalle de Materiales Recibidos ({itemsFactura.length})
                                </label>
                                <button
                                    type="button"
                                    onClick={handleAgregarItem}
                                    style={{
                                        background: '#ecfdf5',
                                        border: '1px solid #a7f3d0',
                                        color: '#047857',
                                        borderRadius: '6px',
                                        padding: '4px 10px',
                                        fontSize: '12px',
                                        fontWeight: 700,
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <Plus size={14} /> Agregar Material
                                </button>
                            </div>

                            <div style={{ border: '1px solid #cbd5e1', borderRadius: '8px', overflow: 'hidden', background: '#ffffff' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                                    <thead>
                                        <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #cbd5e1', color: '#475569', textAlign: 'left' }}>
                                            <th style={{ padding: '8px 10px', width: '25px' }}>#</th>
                                            <th style={{ padding: '8px 10px' }}>Material / Repuesto</th>
                                            <th style={{ padding: '8px 10px', width: '65px', textAlign: 'center' }}>Cant.</th>
                                            <th style={{ padding: '8px 10px', width: '85px', textAlign: 'right' }}>P. Unit.</th>
                                            <th style={{ padding: '8px 10px', width: '60px', textAlign: 'center' }}>% Desc.</th>
                                            <th style={{ padding: '8px 10px', width: '90px', textAlign: 'right' }}>Total</th>
                                            <th style={{ padding: '8px 10px', width: '30px', textAlign: 'center' }}></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {itemsFactura.map((it, idx) => {
                                            const cant = Number(it.cantidad) || 0;
                                            const pu = Number(it.precioUnitario) || 0;
                                            const desc = Number(it.descuentoPorcentaje) || 0;
                                            const totalLinea = Math.round((cant * pu) * (1 - desc / 100));

                                            return (
                                                <tr key={it.id_temporal || idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                                    <td style={{ padding: '8px 10px', color: '#94a3b8', fontWeight: 600 }}>{idx + 1}</td>
                                                    <td style={{ padding: '8px 10px' }}>
                                                        <select
                                                            value={it.articuloId}
                                                            onChange={(e) => handleActualizarItem(idx, 'articuloId', e.target.value)}
                                                            className="facturas-select"
                                                            style={{ padding: '5px 8px', fontSize: '12px', width: '100%' }}
                                                            required
                                                        >
                                                            {categorias.length > 0 ? (
                                                                categorias.map((cat) => {
                                                                    const artsDeCat = articulos.filter(a => String(a.id_categoria || a.categoria_id) === String(cat.id_categoria));
                                                                    if (artsDeCat.length === 0) return null;
                                                                    return (
                                                                        <optgroup key={cat.id_categoria} label={cat.nombre}>
                                                                            {artsDeCat.map((a) => {
                                                                                const aId = a.id_articulo || a.id;
                                                                                const cod = a.codigo_barra || a.codigo_interno || `ART-${aId}`;
                                                                                return (
                                                                                    <option key={aId} value={aId}>
                                                                                        {a.nombre} ({cod})
                                                                                    </option>
                                                                                );
                                                                            })}
                                                                        </optgroup>
                                                                    );
                                                                })
                                                            ) : (
                                                                articulos.map((a) => {
                                                                    const aId = a.id_articulo || a.id;
                                                                    const cod = a.codigo_barra || a.codigo_interno || `ART-${aId}`;
                                                                    return (
                                                                        <option key={aId} value={aId}>
                                                                            {a.nombre} ({cod})
                                                                        </option>
                                                                    );
                                                                })
                                                            )}
                                                            {categorias.length > 0 && articulos.filter(a => !a.id_categoria && !a.categoria_id).length > 0 && (
                                                                <optgroup label="Otros Materiales">
                                                                    {articulos.filter(a => !a.id_categoria && !a.categoria_id).map((a) => {
                                                                        const aId = a.id_articulo || a.id;
                                                                        const cod = a.codigo_barra || a.codigo_interno || `ART-${aId}`;
                                                                        return (
                                                                            <option key={aId} value={aId}>
                                                                                {a.nombre} ({cod})
                                                                            </option>
                                                                        );
                                                                    })}
                                                                </optgroup>
                                                            )}
                                                        </select>
                                                        {it.descripcionOriginal && (
                                                            <div style={{ fontSize: '10.5px', color: '#047857', marginTop: '2px' }}>
                                                                Doc: {it.descripcionOriginal}
                                                            </div>
                                                        )}
                                                        {(() => {
                                                            const solMatch = solicitudesPendientes.find(
                                                                (s) => String(s.id_articulo) === String(it.articuloId) && s.estado === 'Pendiente'
                                                            );
                                                            if (!solMatch) return null;
                                                            return (
                                                                <div style={{ fontSize: '10.5px', color: '#1d4ed8', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                                                                    <ClipboardList size={11} />
                                                                    <span>Cumple {solMatch.codigo_solicitud} (Pedida: {solMatch.cantidad_solicitada})</span>
                                                                </div>
                                                            );
                                                        })()}
                                                    </td>
                                                    <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            max="1000000"
                                                            value={it.cantidad}
                                                            onChange={(e) => handleActualizarItem(idx, 'cantidad', e.target.value === '' ? '' : Number(e.target.value))}
                                                            style={{ width: '55px', padding: '5px', borderRadius: '4px', border: '1px solid #cbd5e1', textAlign: 'center', fontSize: '12px' }}
                                                            required
                                                        />
                                                    </td>
                                                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            max="999999999"
                                                            value={it.precioUnitario}
                                                            onChange={(e) => handleActualizarItem(idx, 'precioUnitario', e.target.value === '' ? '' : Number(e.target.value))}
                                                            style={{ width: '75px', padding: '5px', borderRadius: '4px', border: '1px solid #cbd5e1', textAlign: 'right', fontSize: '12px' }}
                                                            required
                                                        />
                                                    </td>
                                                    <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max="99"
                                                            value={it.descuentoPorcentaje}
                                                            onChange={(e) => handleActualizarItem(idx, 'descuentoPorcentaje', e.target.value === '' ? '' : Math.min(99, Math.max(0, Number(e.target.value))))}
                                                            style={{ width: '45px', padding: '5px', borderRadius: '4px', border: '1px solid #cbd5e1', textAlign: 'center', fontSize: '12px', background: Number(it.descuentoPorcentaje) > 0 ? '#fef3c7' : '#ffffff' }}
                                                        />
                                                    </td>
                                                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#0f172a' }}>
                                                        ${totalLinea.toLocaleString('es-CL')}
                                                    </td>
                                                    <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEliminarItem(idx)}
                                                            disabled={itemsFactura.length <= 1}
                                                            style={{ background: 'transparent', border: 'none', color: itemsFactura.length <= 1 ? '#cbd5e1' : '#ef4444', cursor: itemsFactura.length <= 1 ? 'not-allowed' : 'pointer', padding: '2px' }}
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="facturas-info-box" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                    <FileText size={14} />
                                    <span>Documento / Foto de Respaldo de Factura</span>
                                </span>
                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                    <input
                                        type="file"
                                        ref={inputRespaldoManualRef}
                                        accept="image/*"
                                        style={{ display: 'none' }}
                                        onChange={handleAdjuntarRespaldoManual}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => inputRespaldoManualRef.current?.click()}
                                        style={{
                                            background: '#ffffff',
                                            border: '1px solid #cbd5e1',
                                            color: '#334155',
                                            borderRadius: '6px',
                                            padding: '4px 10px',
                                            fontSize: '11.5px',
                                            fontWeight: 600,
                                            cursor: 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                        }}
                                    >
                                        <Upload size={12} />
                                        <span>{imagenRespaldo ? 'Cambiar Documento' : 'Adjuntar Foto Factura'}</span>
                                    </button>
                                    {imagenRespaldo && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setModalRespaldoAbierto(true)}
                                                style={{
                                                    background: '#047857',
                                                    border: 'none',
                                                    color: '#ffffff',
                                                    borderRadius: '6px',
                                                    padding: '4px 10px',
                                                    fontSize: '11.5px',
                                                    fontWeight: 700,
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                }}
                                            >
                                                <Eye size={12} />
                                                <span>Ver Documento</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setImagenRespaldo('')}
                                                style={{
                                                    background: '#fef2f2',
                                                    border: '1px solid #fecaca',
                                                    color: '#b91c1c',
                                                    borderRadius: '6px',
                                                    padding: '4px 8px',
                                                    fontSize: '11.5px',
                                                    fontWeight: 600,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                Quitar
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                            {imagenRespaldo && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <img
                                        src={obtenerUrlMedia(imagenRespaldo)}
                                        alt="Respaldo de factura adjunto"
                                        onClick={() => setModalRespaldoAbierto(true)}
                                        style={{ height: '64px', width: '86px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #cbd5e1', cursor: 'pointer', background: '#0f172a' }}
                                    />
                                    <span style={{ fontSize: '11.5px' }}>
                                        Este documento quedará guardado y visible tanto en <strong>Finanzas</strong> como para el <strong>Bodeguero</strong> al recibir la entrega.
                                    </span>
                                </div>
                            )}
                        </div>

                        <div className="facturas-info-box">
                            {esFinanzas
                                ? 'Al registrar esta factura desde Finanzas, se guardará el gasto y los materiales quedarán en estado "En camino" en Solicitudes de Compra. El stock en bodega se sumará únicamente cuando Bodega confirme la llegada física.'
                                : 'Al confirmar esta factura, el sistema registrará la compra y actualizará el inventario y el Historial General según corresponda.'}
                        </div>
                    </div>
                </div>

                {/* COLUMNA DERECHA: DESCUENTOS Y TOTALES */}
                <div className="facturas-right-column">
                    <div className="facturas-discounts-panel">
                        <div>
                            <div className="facturas-discounts-title">
                                <Calculator size={16} />
                                <span>Descuentos comerciales adicionales con proveedor:</span>
                            </div>

                            <div className="facturas-discounts-grid">
                                <div>
                                    <label className="facturas-discount-label">Descuento 1 (%)</label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="99"
                                        value={d1}
                                        onChange={(e) => setD1(e.target.value === '' ? '' : Math.min(99, Math.max(0, Number(e.target.value))))}
                                        className="facturas-discount-input"
                                    />
                                </div>

                                <div>
                                    <label className="facturas-discount-label">Descuento 2 (%)</label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="99"
                                        value={d2}
                                        onChange={(e) => setD2(e.target.value === '' ? '' : Math.min(99, Math.max(0, Number(e.target.value))))}
                                        className="facturas-discount-input"
                                    />
                                </div>

                                <div>
                                    <label className="facturas-discount-label">Descuento 3 (%)</label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="99"
                                        value={d3}
                                        onChange={(e) => setD3(e.target.value === '' ? '' : Math.min(99, Math.max(0, Number(e.target.value))))}
                                        className="facturas-discount-input"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="facturas-totals-breakdown">
                            <div className="facturas-total-item">
                                <div className="facturas-total-label">Subtotal Bruto ({itemsFactura.length} prod.)</div>
                                <div className="facturas-total-bruto">${subtotalBruto.toLocaleString('es-CL')}</div>
                            </div>

                            {totalDescuentosLinea > 0 && (
                                <div className="facturas-total-item" style={{ color: '#b45309' }}>
                                    <div className="facturas-total-label">Descuentos por Línea</div>
                                    <div className="facturas-total-bruto">-${totalDescuentosLinea.toLocaleString('es-CL')}</div>
                                </div>
                            )}

                            <div className="facturas-total-item highlight">
                                <div className="facturas-total-label">Neto c/ Descuentos</div>
                                <div className="facturas-total-neto">${neto.toLocaleString('es-CL')}</div>
                            </div>

                            <div className="facturas-total-item">
                                <div className="facturas-total-label">IVA (19%)</div>
                                <div className="facturas-total-iva">${iva.toLocaleString('es-CL')}</div>
                            </div>

                            <div className="facturas-total-item highlight">
                                <div className="facturas-total-label">Total a Pagar Factura</div>
                                <div className="facturas-total-final">${total.toLocaleString('es-CL')}</div>
                            </div>
                        </div>
                    </div>

                    <button type="submit" className="facturas-btn-submit">
                        <Plus size={18} />
                        <span>
                            {esFinanzas
                                ? `Registrar Factura y Enviar a Bodega (${itemsFactura.length} productos)`
                                : `Guardar Factura y Sumar al Stock (${itemsFactura.length} productos)`}
                        </span>
                    </button>
                </div>
            </form>

            {/* MODAL VISTA PREVIA DEL RESPALDO FÍSICO ESCANEADO */}
            {modalRespaldoAbierto && imagenRespaldo && (
                <div className="compras-modal-overlay" style={{ zIndex: 1100 }}>
                    <div className="compras-modal-card" style={{ maxWidth: '820px', width: '92vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column', borderRadius: '14px', overflow: 'hidden' }}>
                        <div style={{ background: '#047857', color: '#ffffff', padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <Receipt size={20} />
                                <strong style={{ fontSize: '15px' }}>Respaldo Físico Escaneado - Folio N° {numeroFactura || 'S/N'}</strong>
                            </div>
                            <button 
                                type="button" 
                                onClick={() => setModalRespaldoAbierto(false)} 
                                style={{ background: 'transparent', border: 'none', color: '#ffffff', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                            >
                                <X size={20} />
                            </button>
                        </div>
                        <div style={{ padding: '16px', overflowY: 'auto', flex: 1, textAlign: 'center', background: '#0f172a' }}>
                            <img 
                                src={obtenerUrlMedia(imagenRespaldo)} 
                                alt="Respaldo Físico" 
                                style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.5)' }} 
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
