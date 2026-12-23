import { Component, inject, signal, OnInit, computed, AfterViewChecked, AfterViewInit, DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import JsBarcode from 'jsbarcode';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { environment } from '../../../environments/environment';
import { CobroService } from '../../core/services/cobro.service';
import { ContratoService } from '../../core/services/contrato.service';
import { AuthService } from '../../core/services/auth.service';
import { CobroProgramado } from '../../core/models/cobro.model';
import { ContratoResponse, esContratoMutualistaMascotas } from '../../core/models/contrato.model';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ErrorAlertComponent } from '../../shared/error-alert/error-alert';
import { ContratoSeleccionService } from '../../core/services/contrato-seleccion.service';

@Component({
  selector: 'app-cobros',
  imports: [CurrencyPipe, DatePipe, NgTemplateOutlet, FormsModule, ErrorAlertComponent],
  templateUrl: './cobros.html'
})
export class CobrosComponent implements OnInit, AfterViewInit, AfterViewChecked {
  readonly esMascotas = computed(() => esContratoMutualistaMascotas(this.contratoActivo()));
  private readonly cobroService = inject(CobroService);
  private readonly contratoService = inject(ContratoService);
  private readonly contratoSeleccion = inject(ContratoSeleccionService);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /** true cuando un admin/agente consulta los cobros de un cliente: no se permiten pagos. */
  readonly soloLectura = signal(false);
  /** Nombre del cliente consultado (titular del contrato) en modo solo lectura. */
  readonly clienteConsultado = computed(() => this.contratoActivo()?.titularNombre ?? '');

  readonly cobros = signal<CobroProgramado[]>([]);
  readonly contratoActivo = signal<ContratoResponse | null>(null);
  /** Todos los contratos del cliente (para el selector multi-contrato). */
  readonly contratos = signal<ContratoResponse[]>([]);
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly mostrarTodasMensualidades = signal(false);
  readonly tabActiva = signal<'mp' | 'transferencia' | 'oxxo'>('mp');
  readonly toastVisible = signal(false);
  readonly loadingMP = signal(false);
  readonly pagoExitoso  = signal(false);
  readonly pagoConfirmado = signal(false);
  private _hideBannerOnNextLoad = false;

  // ── Getters de urgencia de cobro ──────────────────────────────────────────
  /** Días hasta el vencimiento del próximo cobro (negativo = vencido) */
  get diasHastaProximoPago(): number | null {
    const p = this.proximoPago;
    if (!p) return null;
    const hoy  = new Date(); hoy.setHours(0, 0, 0, 0);
    const venc = new Date(p.fechaVencimiento + 'T00:00:00');
    return Math.ceil((venc.getTime() - hoy.getTime()) / (1000 * 60 * 60 * 24));
  }
  /** true si el próximo cobro es VENCIDO o PENDIENTE (≤7 días) */
  get tieneAdeudoUrgente(): boolean {
    const p = this.proximoPago;
    if (!p) return false;
    const vis = this.estadoVisual(p);
    return vis === 'VENCIDO' || vis === 'PENDIENTE';
  }

  // ── Modal Comprobante ──────────────────────────────────────────────────────
  readonly modalComprobanteAbierto = signal(false);
  readonly modoModalComp = signal<'opciones' | 'camara' | 'editar' | 'preview'>('opciones');
  readonly compImgData = signal<string | null>(null);
  readonly compPreviewUrl = signal<string | null>(null);
  readonly compRotacion = signal(0);
  readonly compCropCursor = signal<string>('default');
  readonly compEsPDF = signal(false);
  readonly enviandoComp = signal(false);
  readonly errorComp = signal('');

  private _compStream: MediaStream | null = null;
  private _compImgEl: HTMLImageElement | null = null;
  private _compFinalBlob: Blob | null = null;
  _compNeedCanvasRefresh = false;
  private _barcodeRendered = false;
  private _compCropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
  private _compCropDragHandle: string | null = null;
  private _compCropDragStart = { x: 0, y: 0 };
  private _compCropNormStart = { x: 0, y: 0, w: 1, h: 1 };

  readonly isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

  // ── Resumen calculado ──
  get mensualidadActual(): number {
    return this.contratoActivo()?.mensualidadPactada ?? 0;
  }
  get pagosRealizados(): number {
    return this.cobros().filter(c => c.estadoCobro === 'PAGADO').length;
  }
  /** Cobros mostrados visualmente como PENDIENTE (vencen en ≤7 días) */
  get pagosPendientes(): number {
    return this.cobros().filter(c => this.estadoVisual(c) === 'PENDIENTE').length;
  }
  /** Suma de los montos de todos los cobros visualmente VENCIDO */
  get saldoVencido(): number {
    return this.cobros()
      .filter(c => this.estadoVisual(c) === 'VENCIDO')
      .reduce((s, c) => s + c.monto, 0);
  }
  get cobrosAtrasados(): CobroProgramado[] {
    return this.cobros().filter(c => this.estadoVisual(c) === 'VENCIDO');
  }
  /** Primer cobro no pagado (VENCIDO > PENDIENTE > PROGRAMADA), para la sección de pago */
  get proximoPago(): CobroProgramado | null {
    return this.cobros()
      .filter(c => { const v = this.estadoVisual(c); return v !== 'PAGADO' && v !== 'CANCELADO'; })
      .sort((a, b) => a.numeroMensualidad - b.numeroMensualidad)[0] ?? null;
  }

  // ── Referencia de pago dinámica ──
  get referenciaParaTransferencia(): string {
    const contrato = this.contratoActivo();
    if (!contrato) return '';
    const ahora = new Date();
    const hh = String(ahora.getHours()).padStart(2, '0');
    const mm = String(ahora.getMinutes()).padStart(2, '0');
    const mes = String(ahora.getMonth() + 1).padStart(2, '0');
    const dia = String(ahora.getDate()).padStart(2, '0');
    const anio = ahora.getFullYear();
    return `${contrato.numeroContrato}-${hh}:${mm}-${mes}/${dia}/${anio}`;
  }

  // ── Mensualidades visibles ──
  // Todas en orden cronológico #1 → #N. El contenedor tiene scroll fijo.
  get mensualidadesVisibles(): CobroProgramado[] {
    return [...this.cobros()].sort((a, b) => a.numeroMensualidad - b.numeroMensualidad);
  }

  get historialPagos(): CobroProgramado[] {
    return this.cobros()
      .filter(cobro => cobro.estadoCobro === 'PAGADO')
      .sort((a, b) => b.numeroMensualidad - a.numeroMensualidad);
  }

  ngOnInit() {
    // Se suscribe a los query params para recargar si cambia el cliente sin destruir el componente.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => this.inicializar(params));
  }

  private inicializar(params: ParamMap) {
    const propioId = this.authService.currentUser()?.personaId ?? null;
    const personaIdParam = Number(params.get('personaId'));
    // Solo admin/agente pueden consultar los cobros de otro cliente (?personaId=), en modo solo lectura.
    const consultaCliente = this.authService.isAdminOrAgente()
      && Number.isInteger(personaIdParam) && personaIdParam > 0 && personaIdParam !== propioId;
    const personaId = consultaCliente ? personaIdParam : propioId;

    this.soloLectura.set(consultaCliente);
    this.cobros.set([]);
    this.contratos.set([]);
    this.contratoActivo.set(null);
    this.errorMsg.set('');
    this.modalComprobanteAbierto.set(false);
    this._barcodeRendered = false;

    if (!personaId) { this.loading.set(false); return; }
    this.loading.set(true);

    // Detectar retorno desde MercadoPago con pago exitoso (solo en los cobros propios)
    const qpago      = consultaCliente ? null : params.get('pago');
    const cobroIdStr = params.get('cobro');
    const paymentId  = params.get('collection_id');
    this.pagoExitoso.set(qpago === 'exitoso');

    this.contratoService.listarPorPersona(personaId).subscribe({
      next: contratos => {
        this.contratos.set(contratos);
        const activo = this.contratoSeleccion.obtener(personaId, contratos);
        this.contratoActivo.set(activo);
        if (activo) {
          this.cargarCobros(activo.id);
          if (qpago === 'exitoso' && cobroIdStr && paymentId) {
            // Confirmar directamente con el payment ID de MP (más confiable que esperar el webhook)
            this.cobroService.confirmarPagoMP(+cobroIdStr, paymentId).subscribe({
              next: () => {
                this._hideBannerOnNextLoad = true;
                this.cargarCobros(activo.id);
              },
              error: () => {
                setTimeout(() => this.cargarCobros(activo.id), 5000);
              }
            });
          }
        } else {
          this.loading.set(false);
        }
      },
      error: () => { this.loading.set(false); }
    });
  }

  volverAlPanel() {
    this.router.navigate(['/portal/admin']);
  }

  /** Cambia el contrato mostrado y recarga sus cobros. */
  seleccionarContrato(contratoId: number) {
    const sel = this.contratos().find(c => c.id === contratoId);
    if (!sel) return;
    const personaId = this.soloLectura()
      ? Number(this.route.snapshot.queryParamMap.get('personaId'))
      : (this.authService.currentUser()?.personaId ?? 0);
    this.contratoSeleccion.guardar(personaId, sel.id);
    this.contratoActivo.set(sel);
    this.cargarCobros(sel.id);
  }

  cargarCobros(contratoId: number) {
    this.loading.set(true);
    this.cobroService.listarPorContrato(contratoId).subscribe({
      next: data => {
        this.cobros.set(data);
        this.loading.set(false);
        if (this._hideBannerOnNextLoad) {
          this._hideBannerOnNextLoad = false;
          this.pagoExitoso.set(false);
        }
        this._scrollAlFragmento();
        this._scrollMensualidades();
      },
      error: () => { this.errorMsg.set('Error al cargar cobros.'); this.loading.set(false); }
    });
  }

  private _scrollAlFragmento() {
    const fragment = this.route.snapshot.fragment;
    if (!fragment) return;
    setTimeout(() => {
      const el = document.getElementById(fragment);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }

  /** Auto-scroll del panel Mensualidades al item relevante tras cargar. */
  private _scrollMensualidades() {
    setTimeout(() => {
      const container = document.getElementById('mensualidades-scrollable');
      if (!container) return;
      const sorted = [...this.cobros()].sort((a, b) => a.numeroMensualidad - b.numeroMensualidad);
      // Prioridad: primer VENCIDO → si no, último PAGADO
      const target = sorted.find(c => c.estadoCobro === 'VENCIDO')
        ?? [...sorted].reverse().find(c => c.estadoCobro === 'PAGADO');
      if (!target) return;
      const itemEl = document.getElementById('mes-cobro-' + target.id);
      if (!itemEl) return;
      const cRect = container.getBoundingClientRect();
      const iRect = itemEl.getBoundingClientRect();
      container.scrollTop = Math.max(0, container.scrollTop + (iRect.top - cRect.top) - 8);
    }, 250);
  }

  cambiarTab(tab: 'mp' | 'transferencia' | 'oxxo') {
    this.tabActiva.set(tab);
  }

  pagarConMP() {
    if (this.soloLectura()) return;
    const cobro = this.proximoPago;
    if (!cobro) return;
    this.loadingMP.set(true);
    this.cobroService.crearPreferenciaMP(cobro.id).subscribe({
      next: ({ initPoint, sandboxInitPoint }) => {
        // En desarrollo se usa sandboxInitPoint para poder pagar con usuarios de prueba de MP.
        // En producción se usa initPoint (checkout real).
        window.location.href = environment.production ? initPoint : sandboxInitPoint;
      },
      error: () => {
        this.loadingMP.set(false);
        this.errorMsg.set('No se pudo conectar con Mercado Pago. Intente de nuevo.');
      }
    });
  }

  toggleTodasMensualidades() {
    const expanding = !this.mostrarTodasMensualidades();
    this.mostrarTodasMensualidades.set(expanding);
    if (expanding) this._blinkScroll('mensualidades-scrollable');
  }

  private _blinkScroll(id: string) {
    setTimeout(() => {
      const el = document.getElementById(id);
      if (!el || el.scrollHeight <= el.clientHeight) return;
      el.scrollTo({ top: 80, behavior: 'smooth' });
      setTimeout(() => el.scrollTo({ top: 0, behavior: 'smooth' }), 700);
    }, 200);
  }

  copiar(texto: string) {
    navigator.clipboard.writeText(texto).then(() => {
      this.toastVisible.set(true);
      setTimeout(() => this.toastVisible.set(false), 2000);
    });
  }

  descargarReportePDF() {
    const contrato = this.contratoActivo();
    if (!contrato) return;

    const escapeHtml = (value: unknown): string => String(value ?? '—').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]!);
    const formatDate = (value: string | null | undefined): string => {
      if (!value) return '—';
      const date = new Date(value.includes('T') ? value : `${value}T00:00:00`);
      return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('es-MX');
    };
    const cobros = [...this.cobros()].sort((a, b) => a.numeroMensualidad - b.numeroMensualidad);
    const rows = cobros.map(cobro => {
      const pagado = cobro.estadoCobro === 'PAGADO';
      const fecha = pagado ? (cobro.fechaPago ?? cobro.fechaVencimiento) : cobro.fechaVencimiento;
      return `<tr>
        <td>#${cobro.numeroMensualidad}</td>
        <td>${escapeHtml(formatDate(fecha))}</td>
        <td class="amount">${escapeHtml(Number(cobro.monto).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }))}</td>
        <td>${escapeHtml(cobro.metodoPago)}</td>
        <td>${escapeHtml(this.estadoVisual(cobro))}</td>
      </tr>`;
    }).join('');
    const pagadoTotal = cobros
      .filter(cobro => cobro.estadoCobro === 'PAGADO')
      .reduce((total, cobro) => total + Number(cobro.monto), 0);
    const reporte = window.open('', '_blank', 'width=900,height=700');
    if (!reporte) {
      this.errorMsg.set('Permita las ventanas emergentes para descargar el reporte.');
      return;
    }

    reporte.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8">
      <title>Reporte de pagos ${escapeHtml(contrato.numeroContrato)}</title>
      <style>
        body{font:14px Arial,sans-serif;color:#263a32;margin:36px}
        h1{font-size:20px;margin:0 0 6px;color:#315e48}
        .meta{color:#65736b;font-size:12px;margin-bottom:22px}
        .summary{display:flex;gap:28px;padding:14px 0;border-top:1px solid #dce6df;border-bottom:1px solid #dce6df;margin-bottom:22px}
        .summary span{display:block;color:#718078;font-size:11px;margin-bottom:4px}
        .summary strong{font-size:14px}
        table{border-collapse:collapse;width:100%}
        th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #e5ebe7}
        th{background:#f1f6f2;color:#42644f;font-size:12px}
        .amount{text-align:right;white-space:nowrap}
        @media print{body{margin:16mm}}
      </style></head><body>
      <h1>Historial de pagos</h1>
      <div class="meta">Contrato ${escapeHtml(contrato.numeroContrato)} · ${escapeHtml(contrato.titularNombre)} · ${escapeHtml(contrato.planNombre)}</div>
      <div class="summary">
        <div><span>Precio total del plan</span><strong>${escapeHtml(Number(contrato.precioContratado ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }))}</strong></div>
        <div><span>Pagos realizados</span><strong>${this.pagosRealizados}</strong></div>
        <div><span>Total pagado</span><strong>${escapeHtml(pagadoTotal.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' }))}</strong></div>
      </div>
      <table><thead><tr><th>Pago</th><th>Fecha</th><th class="amount">Monto</th><th>Método</th><th>Estado</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <script>window.addEventListener('load',()=>window.print())</script>
      </body></html>`);
    reporte.document.close();
  }

  /**
   * Estado visual del cobro.
   * El backend ya aplica la regla de 7 días y retorna el estado correcto
   * (PAGADO | CANCELADO | VENCIDO | PENDIENTE | PROGRAMADA).
   * Este método solo expone el valor para que el template lo consuma.
   */
  estadoVisual(cobro: CobroProgramado): string {
    return cobro.estadoCobro;
  }

  estadoBadgeClass(estado: string): string {
    const map: Record<string, string> = {
      'PAGADO':     'mes-badge mes-pagado',
      'PENDIENTE':  'mes-badge mes-pendiente',
      'VENCIDO':    'mes-badge mes-vencido',
      'CANCELADO':  'mes-badge mes-vencido',
      'PROGRAMADA': 'mes-badge mes-programada'
    };
    return map[estado] ?? 'mes-badge';
  }

  estadoIcon(estado: string): string {
    const map: Record<string, string> = {
      'PAGADO':     'bi-check',
      'PENDIENTE':  'bi-clock',
      'VENCIDO':    'bi-exclamation-circle-fill',
      'CANCELADO':  'bi-x-circle',
      'PROGRAMADA': 'bi-calendar2'
    };
    return map[estado] ?? 'bi-circle';
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  ngAfterViewInit() {
    this._renderizarCodigoBarra();
  }

  ngAfterViewChecked() {
    if (this._compNeedCanvasRefresh && this.modoModalComp() === 'editar') {
      this._compNeedCanvasRefresh = false;
      this._actualizarCanvasComp();
    }
    if (!this._barcodeRendered) {
      this._renderizarCodigoBarra();
    }
  }

  // ── Ficha OXXO ────────────────────────────────────────────────────────────

  private _renderizarCodigoBarra() {
    const canvas = document.getElementById('oxxoBarcodeCanvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    this._barcodeRendered = true;
    try {
      JsBarcode(canvas, '5256784379967994', {
        format: 'CODE128',
        lineColor: '#111111',
        width: 2.2,
        height: 68,
        displayValue: false,
        margin: 14,
        background: '#ffffff'
      });
    } catch { /* canvas no visible aún */ }
  }

  descargarFichaOxxo() {
    const srcCanvas = document.getElementById('oxxoBarcodeCanvas') as HTMLCanvasElement | null;
    if (!srcCanvas || srcCanvas.width === 0) return;

    const mxn = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
      .format(this.mensualidadActual);

    const W = Math.max(srcCanvas.width, 480);
    const H = srcCanvas.height + 200;
    const out = document.createElement('canvas');
    out.width  = W;
    out.height = H;
    const ctx = out.getContext('2d')!;

    // Fondo blanco
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // Header OXXO
    ctx.fillStyle = '#DA291C';
    ctx.fillRect(0, 0, W, 52);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px Arial';
    ctx.textAlign = 'left';
    ctx.fillText('OXXO', 18, 34);
    ctx.font = '13px Arial';
    ctx.textAlign = 'right';
    ctx.fillText('Depósito a tarjeta BANAMEX', W - 16, 34);

    // Código de barras centrado
    const bx = Math.floor((W - srcCanvas.width) / 2);
    ctx.drawImage(srcCanvas, bx, 60);

    // Número de tarjeta
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText('5256  7843  7996  7994', W / 2, 60 + srcCanvas.height + 32);

    // Beneficiario
    ctx.fillStyle = '#555555';
    ctx.font = '12px Arial';
    ctx.fillText('BANAMEX (Citibanamex)  ·  Armando Rojas Valdez', W / 2, 60 + srcCanvas.height + 54);

    // Monto
    ctx.fillStyle = '#DA291C';
    ctx.font = 'bold 17px Arial';
    ctx.fillText(`Monto a depositar: ${mxn} MXN`, W / 2, 60 + srcCanvas.height + 80);

    // Concepto
    ctx.fillStyle = '#333333';
    ctx.font = '12px Arial';
    ctx.fillText(`Concepto: ${this.referenciaParaTransferencia}`, W / 2, 60 + srcCanvas.height + 102);

    // Nota
    ctx.fillStyle = '#888888';
    ctx.font = '11px Arial';
    ctx.fillText('Solicite al cajero "depósito a tarjeta BANAMEX" y escanee el código', W / 2, 60 + srcCanvas.height + 126);

    // Borde
    ctx.strokeStyle = '#DA291C';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);

    const link = document.createElement('a');
    link.download = 'ficha-oxxo-banamex.png';
    link.href = out.toDataURL('image/png');
    link.click();
  }

  // ── Modal Comprobante ──────────────────────────────────────────────────────

  abrirModalComprobante() {
    if (this.soloLectura()) return;
    this.modoModalComp.set('opciones');
    this.compImgData.set(null);
    this.compPreviewUrl.set(null);
    this.compRotacion.set(0);
    this.compEsPDF.set(false);
    this.errorComp.set('');
    this._compImgEl = null;
    this._compFinalBlob = null;
    this._compCropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
    this.modalComprobanteAbierto.set(true);
  }

  cerrarModalComprobante() {
    this._detenerCamaraComp();
    this.modalComprobanteAbierto.set(false);
  }

  seleccionarArchivoComp(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    // PDF: skip crop, go directly to preview
    if (file.type === 'application/pdf') {
      this._compFinalBlob = file;
      this.compEsPDF.set(true);
      this.compPreviewUrl.set(null);
      this.modoModalComp.set('preview');
      return;
    }

    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      this.errorComp.set('Solo se permiten imágenes (JPG, PNG, WEBP) o PDF.');
      return;
    }
    this.compEsPDF.set(false);
    const reader = new FileReader();
    reader.onload = e => {
      const dataUrl = e.target?.result as string;
      this.compImgData.set(dataUrl);
      const img = new Image();
      img.onload = () => {
        this._compImgEl = img;
        this.compRotacion.set(0);
        this._compCropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
        this.modoModalComp.set('editar');
        this._compNeedCanvasRefresh = true;
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  async iniciarCamaraComp() {
    this.modoModalComp.set('camara');
    try {
      this._compStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' }
      });
      setTimeout(() => {
        const video = document.getElementById('compVideo') as HTMLVideoElement;
        if (video) { video.srcObject = this._compStream; video.play(); }
      }, 80);
    } catch {
      this.errorComp.set('No se pudo acceder a la cámara.');
      this.modoModalComp.set('opciones');
    }
  }

  capturarFotoComp() {
    const video = document.getElementById('compVideo') as HTMLVideoElement;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0);
    this._detenerCamaraComp();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    this.compImgData.set(dataUrl);
    const img = new Image();
    img.onload = () => {
      this._compImgEl = img;
      this.compRotacion.set(0);
      this._compCropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
      this.modoModalComp.set('editar');
      this._compNeedCanvasRefresh = true;
    };
    img.src = dataUrl;
  }

  _detenerCamaraComp() {
    this._compStream?.getTracks().forEach(t => t.stop());
    this._compStream = null;
  }

  rotarComprobante() {
    this.compRotacion.set((this.compRotacion() + 90) % 360);
    this._compCropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
    setTimeout(() => this._actualizarCanvasComp(), 0);
  }

  // ── Crop pointer events ────────────────────────────────────────────────────

  private _detectCompHandle(px: number, py: number, cx: number, cy: number, cw: number, ch: number, H: number): string | null {
    const near = (ax: number, ay: number) => Math.abs(px - ax) <= H && Math.abs(py - ay) <= H;
    if (near(cx, cy))            return 'tl';
    if (near(cx + cw, cy))       return 'tr';
    if (near(cx, cy + ch))       return 'bl';
    if (near(cx + cw, cy + ch))  return 'br';
    if (Math.abs(py - cy) <= H && px >= cx - H && px <= cx + cw + H)        return 't';
    if (Math.abs(py - (cy + ch)) <= H && px >= cx - H && px <= cx + cw + H) return 'b';
    if (Math.abs(px - cx) <= H && py >= cy - H && py <= cy + ch + H)        return 'l';
    if (Math.abs(px - (cx + cw)) <= H && py >= cy - H && py <= cy + ch + H) return 'r';
    if (px >= cx && px <= cx + cw && py >= cy && py <= cy + ch)              return 'move';
    return null;
  }

  private readonly _cursorMap: Record<string, string> = {
    tl: 'nw-resize', tr: 'ne-resize', bl: 'sw-resize', br: 'se-resize',
    t: 'n-resize', b: 's-resize', l: 'w-resize', r: 'e-resize', move: 'grab'
  };

  compCropPointerDown(e: PointerEvent) {
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const H  = Math.max(canvas.width * 0.055, 14);
    const cx = this._compCropNorm.x * canvas.width,  cy = this._compCropNorm.y * canvas.height;
    const cw = this._compCropNorm.w * canvas.width,  ch = this._compCropNorm.h * canvas.height;
    const handle = this._detectCompHandle(px, py, cx, cy, cw, ch, H);
    if (!handle) return;
    this._compCropDragHandle = handle;
    this._compCropDragStart  = { x: px, y: py };
    this._compCropNormStart  = { ...this._compCropNorm };
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  compCropPointerMove(e: PointerEvent) {
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);
    if (this._compCropDragHandle) {
      const dx = (px - this._compCropDragStart.x) / canvas.width;
      const dy = (py - this._compCropDragStart.y) / canvas.height;
      const s = this._compCropNormStart;
      const MIN = 0.06;
      let { x, y, w, h } = s;
      switch (this._compCropDragHandle) {
        case 'tl': x = Math.max(0, Math.min(s.x + s.w - MIN, s.x + dx)); y = Math.max(0, Math.min(s.y + s.h - MIN, s.y + dy)); w = s.w - (x - s.x); h = s.h - (y - s.y); break;
        case 'tr': w = Math.max(MIN, Math.min(1 - s.x, s.w + dx)); y = Math.max(0, Math.min(s.y + s.h - MIN, s.y + dy)); h = s.h - (y - s.y); break;
        case 'bl': x = Math.max(0, Math.min(s.x + s.w - MIN, s.x + dx)); w = s.w - (x - s.x); h = Math.max(MIN, Math.min(1 - s.y, s.h + dy)); break;
        case 'br': w = Math.max(MIN, Math.min(1 - s.x, s.w + dx)); h = Math.max(MIN, Math.min(1 - s.y, s.h + dy)); break;
        case 't':  y = Math.max(0, Math.min(s.y + s.h - MIN, s.y + dy)); h = s.h - (y - s.y); break;
        case 'b':  h = Math.max(MIN, Math.min(1 - s.y, s.h + dy)); break;
        case 'l':  x = Math.max(0, Math.min(s.x + s.w - MIN, s.x + dx)); w = s.w - (x - s.x); break;
        case 'r':  w = Math.max(MIN, Math.min(1 - s.x, s.w + dx)); break;
        case 'move': x = Math.max(0, Math.min(1 - s.w, s.x + dx)); y = Math.max(0, Math.min(1 - s.h, s.y + dy)); break;
      }
      this._compCropNorm = { x, y, w, h };
      this._actualizarCanvasComp();
      const base = this._cursorMap[this._compCropDragHandle] ?? 'default';
      this.compCropCursor.set(base === 'grab' ? 'grabbing' : base);
    } else {
      const H  = Math.max(canvas.width * 0.055, 14);
      const cx = this._compCropNorm.x * canvas.width,  cy = this._compCropNorm.y * canvas.height;
      const cw = this._compCropNorm.w * canvas.width,  ch = this._compCropNorm.h * canvas.height;
      const handle = this._detectCompHandle(px, py, cx, cy, cw, ch, H);
      this.compCropCursor.set(handle ? (this._cursorMap[handle] ?? 'default') : 'default');
    }
  }

  compCropPointerUp(e: PointerEvent) {
    this._compCropDragHandle = null;
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const H  = Math.max(canvas.width * 0.055, 14);
    const cx = this._compCropNorm.x * canvas.width,  cy = this._compCropNorm.y * canvas.height;
    const cw = this._compCropNorm.w * canvas.width,  ch = this._compCropNorm.h * canvas.height;
    const handle = this._detectCompHandle(px, py, cx, cy, cw, ch, H);
    this.compCropCursor.set(handle ? (this._cursorMap[handle] ?? 'default') : 'default');
  }

  private _actualizarCanvasComp() {
    const canvas = document.getElementById('compEditCanvas') as HTMLCanvasElement;
    const img = this._compImgEl;
    if (!canvas || !img) return;
    const rot = this.compRotacion();
    const swapped = rot === 90 || rot === 270;
    const rotW = swapped ? img.naturalHeight : img.naturalWidth;
    const rotH = swapped ? img.naturalWidth  : img.naturalHeight;
    const maxW = Math.max((canvas.parentElement?.clientWidth ?? 320) - 2, 120);
    const scale = maxW / rotW;
    const dispW = Math.max(Math.round(rotW * scale), 1);
    const dispH = Math.max(Math.round(rotH * scale), 1);
    canvas.width = dispW; canvas.height = dispH;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, dispW, dispH);
    ctx.save();
    ctx.translate(dispW / 2, dispH / 2);
    ctx.rotate(rot * Math.PI / 180);
    ctx.drawImage(img, -(img.naturalWidth * scale) / 2, -(img.naturalHeight * scale) / 2,
                  img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.restore();
    const cropX = Math.round(this._compCropNorm.x * dispW);
    const cropY = Math.round(this._compCropNorm.y * dispH);
    const cropW = Math.max(Math.round(this._compCropNorm.w * dispW), 10);
    const cropH = Math.max(Math.round(this._compCropNorm.h * dispH), 10);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, dispW, cropY);
    ctx.fillRect(0, cropY + cropH, dispW, dispH - cropY - cropH);
    ctx.fillRect(0, cropY, cropX, cropH);
    ctx.fillRect(cropX + cropW, cropY, dispW - cropX - cropW, cropH);
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 0.5;
    for (let i = 1; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(cropX + cropW * i / 3, cropY); ctx.lineTo(cropX + cropW * i / 3, cropY + cropH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cropX, cropY + cropH * i / 3); ctx.lineTo(cropX + cropW, cropY + cropH * i / 3); ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 5.5;
    ctx.strokeRect(cropX + 0.5, cropY + 0.5, cropW - 1, cropH - 1);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
    ctx.strokeRect(cropX + 0.5, cropY + 0.5, cropW - 1, cropH - 1);
    const CL = Math.max(Math.min(cropW, cropH) * 0.14, 12);
    ctx.lineCap = 'square';
    const corners: [number,number,number,number,number,number][] = [
      [cropX,        cropY,        cropX + CL,         cropY,        cropX,        cropY + CL],
      [cropX + cropW,cropY,        cropX + cropW - CL, cropY,        cropX + cropW,cropY + CL],
      [cropX,        cropY + cropH,cropX + CL,         cropY + cropH,cropX,        cropY + cropH - CL],
      [cropX + cropW,cropY + cropH,cropX + cropW - CL, cropY + cropH,cropX + cropW,cropY + cropH - CL],
    ];
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 6;
    for (const [x1, y1, x2, y2, x3, y3] of corners) {
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x1, y1); ctx.lineTo(x3, y3); ctx.stroke();
    }
    ctx.strokeStyle = '#000'; ctx.lineWidth = 4;
    for (const [x1, y1, x2, y2, x3, y3] of corners) {
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x1, y1); ctx.lineTo(x3, y3); ctx.stroke();
    }
    if (cropW > 60 && cropH > 60) {
      const mids: [number,number][] = [
        [cropX + cropW / 2, cropY], [cropX + cropW / 2, cropY + cropH],
        [cropX, cropY + cropH / 2], [cropX + cropW, cropY + cropH / 2],
      ];
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
      for (const [mx, my] of mids) {
        ctx.beginPath(); ctx.arc(mx, my, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    const cssRatio = maxW / dispW;
    const topTrimCss = Math.round(cropY * 0.5 * cssRatio);
    const showHCss   = Math.round((cropH + dispH) * 0.5 * cssRatio);
    canvas.style.marginTop = `-${topTrimCss}px`;
    const wrap = canvas.parentElement as HTMLElement;
    if (wrap) wrap.style.height = `${showHCss}px`;
  }

  aplicarEdicionComp() {
    const img = this._compImgEl;
    if (!img) return;
    const rot = this.compRotacion();
    const swapped = rot === 90 || rot === 270;
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width  = swapped ? img.naturalHeight : img.naturalWidth;
    rotCanvas.height = swapped ? img.naturalWidth  : img.naturalHeight;
    const rotCtx = rotCanvas.getContext('2d')!;
    rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rotCtx.rotate(rot * Math.PI / 180);
    rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    const rw = rotCanvas.width, rh = rotCanvas.height;
    const cropX = Math.round(rw * this._compCropNorm.x);
    const cropY = Math.round(rh * this._compCropNorm.y);
    const cropW = Math.max(Math.round(rw * this._compCropNorm.w), 1);
    const cropH = Math.max(Math.round(rh * this._compCropNorm.h), 1);
    const TARGET_W = Math.max(cropW, 1280);
    const upScale  = TARGET_W / cropW;
    const TARGET_H = Math.round(cropH * upScale);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = TARGET_W; outCanvas.height = TARGET_H;
    const outCtx = outCanvas.getContext('2d')!;
    outCtx.filter = 'contrast(1.04) brightness(1.01)';
    outCtx.drawImage(rotCanvas, cropX, cropY, cropW, cropH, 0, 0, TARGET_W, TARGET_H);
    outCtx.filter = 'none';
    outCanvas.toBlob(blob => {
      if (!blob) return;
      this._compFinalBlob = blob;
      this.compPreviewUrl.set(outCanvas.toDataURL('image/jpeg', 0.92));
      this.modoModalComp.set('preview');
    }, 'image/jpeg', 0.92);
  }

  async enviarComprobanteWhatsApp() {
    if (this.soloLectura() || !this._compFinalBlob) return;
    this.enviandoComp.set(true);
    const isPdf = this._compFinalBlob.type === 'application/pdf';
    const fileName = isPdf ? 'comprobante.pdf' : 'comprobante.jpg';
    const file = new File([this._compFinalBlob], fileName, { type: this._compFinalBlob.type });
    const texto = `Te comparto el comprobante de pago del socio ${this.contratoActivo()?.titularNombre ?? ''}`;
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Comprobante de pago', text: texto });
      } else {
        // Desktop fallback: download + open WhatsApp Web
        const objUrl = URL.createObjectURL(this._compFinalBlob);
        const a = document.createElement('a');
        a.href = objUrl; a.download = 'comprobante.jpg'; a.click();
        setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
        const waUrl = `https://api.whatsapp.com/send?phone=527821574801&text=${encodeURIComponent(texto)}`;
        window.open(waUrl, '_blank');
      }
    } catch { /* user cancelled share */ }
    this.enviandoComp.set(false);
    this.cerrarModalComprobante();
  }
}
