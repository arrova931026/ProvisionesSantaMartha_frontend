import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ReactiveFormsModule, FormsModule, FormBuilder, Validators, FormArray, FormGroup } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { forkJoin, of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { PersonaService } from '../../core/services/persona.service';
import { ContratoService } from '../../core/services/contrato.service';
import { DocumentoService } from '../../core/services/documento.service';
import { PersonaResponse } from '../../core/models/persona.model';
import { DocumentosPendientesResponse } from '../../core/models/documento.model';
import { IneFrameAnalysis, IneScannerPoint } from '../../core/models/ine-scan.model';
import { IneImageScannerService } from '../../core/services/ine-image-scanner.service';
import { environment } from '../../../environments/environment';
import { TipoPlan, CONDICIONES_MUTUALISTA_MASCOTAS } from '../../core/models/tarifa.model';
import { ErrorAlertComponent } from '../../shared/error-alert/error-alert';

interface Plan {
  id: number;
  nombre: string;
  descripcion?: string;
  tipoPlan: PlanTipo;
  precioTotal: number;
  mensualidad: number;
  duracionMeses: number;
  numeroBeneficiarios: number;
  incrementoPorcentualAnual?: boolean;
  aportacionDiaria?: number;
  condiciones?: string;
  articulosIncluidos: { nombre: string; descripcion?: string; modalidad?: 'CREMACION' | 'INHUMACION' | null }[];
}

type PlanTipo = TipoPlan;
type FrecuenciaPago = 'SEMANAL' | 'QUINCENAL' | 'MENSUAL' | 'ANUAL';

interface Parentesco {
  id: number;
  clave: string;
  nombre: string;
}

interface DocTipo {
  clave: string;
  etiqueta: string;
  subido: boolean;
  mime?: string;
  archivo?: File;
}

@Component({
  selector: 'app-crear-contrato',
  imports: [ReactiveFormsModule, FormsModule, RouterLink, ErrorAlertComponent],
  templateUrl: './crear-contrato.html'
})
export class CrearContratoComponent implements OnInit, OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly personaService = inject(PersonaService);
  private readonly contratoService = inject(ContratoService);
  private readonly documentoService = inject(DocumentoService);
  private readonly ineImageScanner = inject(IneImageScannerService);
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);

  readonly paso = signal<1 | 2 | 3 | 4>(1);
  readonly loading = signal(true);
  readonly guardando = signal(false);
  readonly errorMsg = signal('');
  readonly successMsg = signal('');
  readonly persona = signal<PersonaResponse | null>(null);
  readonly errorElegibilidad = signal('');

  // ── Completar datos del cliente (solo cuando el admin crea para otro) ──
  readonly esAdminParaOtro = signal(false);
  readonly formDatosVisibles = signal(false);
  readonly guardandoDatos = signal(false);
  readonly datosMsg = signal('');
  datosForm = {
    curp: '',
    rfc: '',
    fechaNacimiento: '',
    sexo: '',
    correo: '',
    telefono: '',
    calle: '',
    numeroExt: '',
    colonia: '',
    municipio: '',
    estado: '',
    codigoPostal: ''
  };

  // ── Paso 1: documentos ──
  readonly docs = signal<DocTipo[]>([
    { clave: 'INE',             etiqueta: 'Credencial INE / IFE',              subido: false },
    /*{ clave: 'CURP',            etiqueta: 'CURP',                               subido: false },
    { clave: 'COMPROBANTE_DOM', etiqueta: 'Comprobante de domicilio',           subido: false },
    { clave: 'ACTA_NAC',        etiqueta: 'Acta de nacimiento',                 subido: false },
    { clave: 'RFC',             etiqueta: 'RFC / Constancia fiscal',            subido: false },*/
  ]);

  // modal de carga de documento
  readonly modalDocAbierto = signal(false);
  readonly cerrandoModalDoc = signal(false);
  readonly modalDocClave = signal('');
  readonly modalDocEtiqueta = signal('');
  readonly subiendoDoc = signal(false);
  readonly errorDoc = signal('');

  // modal de confirmación de eliminación
  readonly modalEliminarAbierto = signal(false);
  readonly modalEliminarClave = signal('');
  readonly modalEliminarEtiqueta = signal('');
  readonly eliminandoDoc = signal(false);
  readonly errorEliminar = signal('');
  private streamDoc: MediaStream | null = null;
  readonly isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
  readonly modoModalDoc = signal<'opciones' | 'camara' | 'preview' | 'editar' | 'procesando'>('opciones');
  readonly docPreviewUrl = signal<string | null>(null);
  readonly docImgData = signal<string | null>(null);
  readonly docRotacion = signal(0);
  readonly cropCursor = signal<string>('default');
  readonly ineRectifying = signal(false);
  readonly ineTransition = signal<'recuperando' | 'listo' | null>(null);
  private ineTransitionTimer: ReturnType<typeof setTimeout> | null = null;
  private ineTransitionVersion = 0;
  readonly ineDetecting = signal(false);
  readonly ineFrameAnalysis = signal<IneFrameAnalysis | null>(null);
  readonly ineCorners = signal<IneScannerPoint[]>([]);
  readonly bordesRecorteIne = ['superior', 'derecho', 'inferior', 'izquierdo'] as const;
  readonly ineLado = signal<'frente' | 'reverso'>('frente');
  private ineAnversoFile: File | null = null;
  private ineReversoFile: File | null = null;
  private ineSourceFile: File | null = null;
  private draggedIneCorner: number | null = null;
  private ineLineDrag: {
    borde: 'superior' | 'derecho' | 'inferior' | 'izquierdo';
    pointerId: number;
    inicioX: number;
    inicioY: number;
    ancho: number;
    alto: number;
    esquinas: IneScannerPoint[];
  } | null = null;
  private ineCameraScanTimer: ReturnType<typeof setInterval> | null = null;
  private ineCameraScanBusy = false;
  private ineCameraGeneration = 0;
  private ineCameraStableFrames = 0;
  private ineCameraPreviousCorners: IneScannerPoint[] = [];
  private ineImageCapture: { takePhoto: () => Promise<Blob> } | null = null;
  private _cropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
  private _cropDragHandle: string | null = null;
  private _cropDragStart = { x: 0, y: 0 };
  private _cropNormStart = { x: 0, y: 0, w: 1, h: 1 };
  private docArchivoSeleccionado: File | null = null;
  private _docImgEl: HTMLImageElement | null = null;

  readonly todosDocsSubidos = computed(() => this.docs().every(d => d.subido));
  readonly puedeContinuarDocumentos = computed(() => this.todosDocsSubidos());

  // ── Paso 2: planes ──
  readonly planes = signal<Plan[]>([]);
  readonly planSeleccionado = signal<Plan | null>(null);
  readonly tipoPlanActivo = signal<PlanTipo | null>(null);
  readonly tipoPlanMovilSeleccionado = signal<PlanTipo | null>(null);
  readonly frecuenciaPago = signal<FrecuenciaPago | null>(null);
  readonly tiposPlan: { clave: PlanTipo; nombre: string; nombreMovil: string; subtitulo: string; icono: string }[] = [
    { clave: 'MUTUALISTA', nombre: 'Mutualista', nombreMovil: 'Mutualista', subtitulo: 'Aportación solidaria', icono: 'bi-heart-pulse' },
    { clave: 'HUMANOS', nombre: 'Previsión de Humanos', nombreMovil: 'Previsión humanos', subtitulo: 'Protección para tu familia', icono: 'bi-people' },
    { clave: 'MUTUALISTA_MASCOTAS', nombre: 'Mutualista de Mascotas', nombreMovil: 'Mutualista mascotas', subtitulo: 'Protección anual para tu mascota', icono: 'bi-heart' },
    { clave: 'MASCOTAS', nombre: 'Previsión de Mascotas', nombreMovil: 'Previsión Mascotas', subtitulo: 'Cuidado para tu compañero', icono: 'bi-paw' }
  ];
  readonly planesVisibles = computed(() => {
    const tipoActivo = this.tipoPlanActivo();
    return tipoActivo ? this.planes().filter(plan => plan.tipoPlan === tipoActivo) : [];
  });

  // ── Paso 3: beneficiarios ──
  readonly parentescos = signal<Parentesco[]>([]);
  readonly benefForm = this.fb.group({ beneficiarios: this.fb.array([]) });
  get benefArray(): FormArray { return this.benefForm.get('beneficiarios') as FormArray; }

  readonly esMutualistaMascotas = computed(() => this.planSeleccionado()?.tipoPlan === 'MUTUALISTA_MASCOTAS');
  readonly esPrevisionMascotas = computed(() => this.planSeleccionado()?.tipoPlan === 'MASCOTAS');
  readonly maxBeneficiarios = computed(() => {
    if (this.esMutualistaMascotas()) return 0;
    if (this.esPrevisionMascotas()) return this.planSeleccionado()?.numeroBeneficiarios || 1;
    return this.planSeleccionado()?.numeroBeneficiarios ?? 0;
  });
  readonly condicionesMascotas = CONDICIONES_MUTUALISTA_MASCOTAS;
  readonly mascotaForm = this.fb.nonNullable.group({
    nombre: ['', [Validators.required, Validators.pattern(/\S/)]],
    especie: ['', [Validators.required, Validators.pattern(/\S/)]],
    raza: ['', [Validators.required, Validators.pattern(/\S/)]],
    peso: [0, [Validators.required, Validators.min(Number.MIN_VALUE), Validators.pattern(/^\d+(\.\d+)?$/)]],
    colorCaracteristicas: ['', [Validators.required, Validators.pattern(/\S/)]]
  });
  readonly fechaInicio = signal(this.fechaLocal(new Date()));
  readonly fechaFinEstimada = computed(() => {
    const [anio, mes, dia] = this.fechaInicio().split('-').map(Number);
    const meses = this.planSeleccionado()?.duracionMeses ?? 12;
    const mesFin = new Date(anio, mes - 1 + meses, 1);
    const ultimoDia = new Date(mesFin.getFullYear(), mesFin.getMonth() + 1, 0).getDate();
    const fin = new Date(mesFin.getFullYear(), mesFin.getMonth(), Math.min(dia, ultimoDia));
    return this.fechaLocal(fin);
  });

  esTipoMascotas(tipo: PlanTipo): boolean {
    return tipo === 'MASCOTAS' || tipo === 'MUTUALISTA_MASCOTAS';
  }

  private fechaLocal(fecha: Date): string {
    return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
  }

  private validarMascota(): boolean {
    this.mascotaForm.markAllAsTouched();
    if (this.mascotaForm.invalid || !Number.isFinite(this.mascotaForm.getRawValue().peso)) {
      this.errorMsg.set('Complete todos los datos de la mascota e indique un peso mayor que cero en kg.');
      return false;
    }
    return true;
  }

  // ── Paso 2: Video de consentimiento ───────────────────────────────────────
  readonly videoEstado = signal<'listo' | 'grabando' | 'detenido'>('listo');
  readonly videoUrl = signal<string | null>(null);
  readonly videoBlob = signal<Blob | null>(null);
  readonly videoSubido = signal(false);
  readonly subiendoVideo = signal(false);
  readonly errorVideo = signal('');
  readonly permisoVideoRequerido = signal(false);
  readonly solicitandoVideo = signal(false);
  readonly segundosRestantes = signal(30);
  private videoStream: MediaStream | null = null;
  private videoCameraVersion = 0;
  private mediaRecorder: MediaRecorder | null = null;
  private videoChunks: Blob[] = [];
  private videoCountdownTimer: ReturnType<typeof setInterval> | null = null;

  readonly leyendaConsentimiento = computed(() => {
    const p = this.persona();
    if (!p) return '';
    const nombre = [p.nombre, p.apPaterno, p.apMaterno].filter(Boolean).join(' ');
    const curp = p.curp ?? '(sin CURP registrado)';
    //return `Yo ${nombre} con CURP ${curp} declaro que todos los datos que proporciono son veraderos`;
    return `Yo ${nombre} declaro que todos los datos que proporciono son verdaderos`;
  });

  // ── Detección de móvil (≤768px) para mostrar la barra inferior ──────────
  /** Ruta de regreso: al panel admin si viene con ?personaId=, si no a mis-datos */
  get rutaRegreso(): string {
    return this.route.snapshot.queryParamMap.get('personaId') ? '/portal/admin' : '/portal/mis-datos';
  }

  ngOnInit() {
    // Si viene del panel admin con ?personaId=, usa ese cliente; si no, el usuario logueado
    const personaIdParam = this.route.snapshot.queryParamMap.get('personaId');
    const pid = personaIdParam ? +personaIdParam : this.auth.currentUser()?.personaId;
    if (!pid) { this.router.navigate(['/portal/mis-datos']); return; }
    this.esAdminParaOtro.set(!!personaIdParam && (this.auth.isAdmin() || this.auth.isAgente()));

    forkJoin({
      persona: this.personaService.obtener(pid),
      pendientes: this.documentoService.obtenerPendientes(pid).pipe(catchError(() => of<DocumentosPendientesResponse>({ completo: false, faltantes: [] }))),
      planes: this.http.get<Plan[]>(`${environment.apiUrl}/planes`).pipe(catchError(() => {
        this.errorMsg.set('No se pudieron cargar los planes. Verifique su sesión y vuelva a intentarlo.');
        return of<Plan[]>([]);
      })),
      parentescos: this.http.get<Parentesco[]>(`${environment.apiUrl}/catalogos/parentescos`).pipe(catchError(() => of<Parentesco[]>([])))
    }).subscribe({
      next: ({ persona, pendientes, planes, parentescos }) => {
        this.persona.set(persona);
        this.planes.set(planes);
        if (this.frecuenciaPago() && !this.planSeleccionado()) {
          const planMutualista = planes.find(plan => plan.tipoPlan?.trim().toUpperCase() === 'MUTUALISTA');
          if (planMutualista) this.seleccionarPlan(planMutualista);
        }
        // Solo permitir Cónyuge e Hijo(a) como parentescos válidos
        this.parentescos.set(parentescos.filter(p => ['CONYUGE', 'HIJO'].includes(p.clave)));

        // Verificar campos obligatorios para crear contrato (mismos que exige el backend)
        const faltantes: string[] = [];
        if (!persona.fechaNacimiento)        faltantes.push('fecha de nacimiento');
        if (!persona.sexo?.trim())           faltantes.push('sexo');
        if (!persona.curp?.trim())           faltantes.push('CURP');
        if (!persona.rfc?.trim())            faltantes.push('RFC');
        if (!persona.correo?.trim())         faltantes.push('correo');
        if (!persona.telefono?.trim())       faltantes.push('teléfono');
        if (!persona.calle?.trim())          faltantes.push('calle');
        if (!persona.colonia?.trim())        faltantes.push('colonia');
        if (!persona.municipio?.trim())      faltantes.push('municipio');
        if (!persona.estado?.trim())         faltantes.push('estado');
        if (!persona.codigoPostal?.trim())   faltantes.push('código postal');
        if (faltantes.length > 0) {
          this.errorElegibilidad.set(
            `Datos incompletos: ${faltantes.join(', ')}.`
          );
        }

        // Marcar documentos ya subidos
        const docsFaltantes = new Set(pendientes.faltantes ?? []);
        this.docs.update(list =>
          list.map(d => ({ ...d, subido: !docsFaltantes.has(d.clave) }))
        );

        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  // ─── Paso 1 helpers ───────────────────────────────────────────────────────

  /** Abre el formulario para completar los datos faltantes del cliente (admin). */
  abrirFormDatos() {
    const p = this.persona();
    if (!p) return;
    this.datosForm = {
      curp:         p.curp ?? '',
      rfc:          p.rfc ?? '',
      fechaNacimiento: p.fechaNacimiento ?? '',
      sexo:         p.sexo ?? '',
      correo:       p.correo ?? '',
      telefono:     p.telefono ?? '',
      calle:        p.calle ?? '',
      numeroExt:    p.numeroExt ?? '',
      colonia:      p.colonia ?? '',
      municipio:    p.municipio ?? '',
      estado:       p.estado ?? '',
      codigoPostal: p.codigoPostal ?? ''
    };
    this.datosMsg.set('');
    this.formDatosVisibles.set(true);
  }

  cerrarFormDatos() {
    this.formDatosVisibles.set(false);
  }

  /** Guarda los datos del cliente y re-evalúa la elegibilidad. */
  guardarDatosCliente() {
    const p = this.persona();
    if (!p) return;

    const f = this.datosForm;

    // Validar todos los campos obligatorios (mismos que exige el backend al contratar)
    const faltantes: string[] = [];
    if (!f.curp?.trim())           faltantes.push('CURP');
    if (!f.rfc?.trim())            faltantes.push('RFC');
    if (!f.fechaNacimiento?.trim()) faltantes.push('fecha de nacimiento');
    if (!f.sexo?.trim())           faltantes.push('sexo');
    if (!f.correo?.trim())         faltantes.push('correo');
    if (!f.telefono?.trim())       faltantes.push('teléfono');
    if (!f.calle?.trim())          faltantes.push('calle');
    if (!f.colonia?.trim())        faltantes.push('colonia');
    if (!f.municipio?.trim())      faltantes.push('municipio');
    if (!f.estado?.trim())         faltantes.push('estado');
    if (!f.codigoPostal?.trim())   faltantes.push('código postal');

    if (faltantes.length > 0) {
      this.datosMsg.set(`Complete los campos obligatorios: ${faltantes.join(', ')}.`);
      return;
    }

    if (!/^\d{10}$/.test(f.telefono)) {
      this.datosMsg.set('El teléfono debe tener exactamente 10 dígitos.');
      return;
    }
    if (f.curp.length !== 18) {
      this.datosMsg.set('La CURP debe tener 18 caracteres.');
      return;
    }
    if (!/^\d{5}$/.test(f.codigoPostal)) {
      this.datosMsg.set('El código postal debe tener 5 dígitos.');
      return;
    }

    this.guardandoDatos.set(true);
    this.datosMsg.set('');

    this.personaService.actualizar(p.id, {
      nombre:       p.nombre,
      apPaterno:    p.apPaterno,
      apMaterno:    p.apMaterno,
      fechaNacimiento: f.fechaNacimiento,
      sexo:         f.sexo,
      correo:       f.correo,
      curp:         f.curp,
      rfc:          f.rfc,
      telefono:     f.telefono,
      calle:        f.calle,
      numeroExt:    f.numeroExt || undefined,
      colonia:      f.colonia,
      municipio:    f.municipio,
      estado:       f.estado,
      codigoPostal: f.codigoPostal
    }).subscribe({
      next: actualizada => {
        this.persona.set(actualizada);
        this.guardandoDatos.set(false);
        this.formDatosVisibles.set(false);
        this.errorElegibilidad.set('');
        this.errorMsg.set('');
      },
      error: (err) => {
        this.guardandoDatos.set(false);
        this.datosMsg.set(err?.error?.mensaje ?? err?.error?.message ?? 'Error al guardar los datos.');
      }
    });
  }

  abrirModalDoc(clave: string, etiqueta: string) {
    this.modalDocClave.set(clave);
    this.modalDocEtiqueta.set(etiqueta);
    this.modoModalDoc.set('opciones');
    this.docPreviewUrl.set(null);
    this.docImgData.set(null);
    this._docImgEl = null;
    this.docArchivoSeleccionado = null;
    this.docRotacion.set(0);
    this._cropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
    if (clave === 'INE') {
      this.ineAnversoFile = null;
      this.ineReversoFile = null;
      this.ineLado.set('frente');
      this.ineSourceFile = null;
      this.ineFrameAnalysis.set(null);
      this.ineCorners.set([]);
    }
    this.errorDoc.set('');
    this.modalDocAbierto.set(true);
  }

  abrirSelectorIne() {
    const input = document.getElementById('ineNativeCapture') as HTMLInputElement | null;
    if (!input) return;
    input.value = '';
    input.click();
  }

  volverAExaminarIne() {
    const previewUrl = this.docPreviewUrl();
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    this.docPreviewUrl.set(null);
    this.ineSourceFile = null;
    this.docArchivoSeleccionado = null;
    this.ineFrameAnalysis.set(null);
    this.ineCorners.set([]);
    if (this.ineLado() === 'frente') this.ineAnversoFile = null;
    else this.ineReversoFile = null;
    this.errorDoc.set('');
    this.modoModalDoc.set('opciones');
    this.abrirSelectorIne();
  }

  cancelarCargaIne() {
    this.paso.set(1);
    this.ineLado.set('frente');
    this.ineAnversoFile = null;
    this.ineReversoFile = null;
    this.ineSourceFile = null;
    this.ineFrameAnalysis.set(null);
    this.ineCorners.set([]);
    this.errorDoc.set('');
    this.cerrarModalDoc();
  }

  cerrarModalDoc() {
    this.cancelarTransicionIne();
    this.modalDocAbierto.set(false);
    this.detenerCamaraDoc();
    this.ineImageScanner.liberar();
    const previewUrl = this.docPreviewUrl();
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    this.docPreviewUrl.set(null);
  }

  private cancelarTransicionIne() {
    this.ineTransitionVersion++;
    if (this.ineTransitionTimer) clearTimeout(this.ineTransitionTimer);
    this.ineTransitionTimer = null;
    this.ineTransition.set(null);
    this.ineRectifying.set(false);
    this.cerrandoModalDoc.set(false);
  }

  seleccionarArchivoDoc(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (this.modalDocClave() === 'INE') {
      if (!file.type.startsWith('image/')) {
        this.errorDoc.set('Selecciona una fotografía JPG o PNG del frente de la credencial.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        this.errorDoc.set('La imagen supera el tamaño máximo de 15 MB.');
        return;
      }
      void this.prepararImagenIne(file);
      return;
    }
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      this.errorDoc.set('Solo se permiten imágenes (JPG, PNG, WEBP) o PDF.');
      return;
    }
    if (file.type === 'application/pdf') {
      this.docArchivoSeleccionado = file;
      this.docPreviewUrl.set(null);
      this.modoModalDoc.set('preview');
    } else {
      const reader = new FileReader();
      reader.onload = e => {
        const dataUrl = e.target?.result as string;
        this.docImgData.set(dataUrl);
        const img = new Image();
        img.onload = () => {
          this._docImgEl = img;
          this.docRotacion.set(0);
          this._cropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
          this.modoModalDoc.set('editar');
          setTimeout(() => this._actualizarCanvasEdicion(), 60);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    }
  }

  private async prepararImagenIne(file: File) {
    this.errorDoc.set('');
    this.ineSourceFile = file;
    this.docArchivoSeleccionado = null;
    const previewUrl = this.docPreviewUrl();
    if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
    this.docPreviewUrl.set(URL.createObjectURL(file));
    this.ineFrameAnalysis.set(null);
    this.ineCorners.set([
      { x: 0.02, y: 0.02 }, { x: 0.98, y: 0.02 },
      { x: 0.98, y: 0.98 }, { x: 0.02, y: 0.98 }
    ]);
    this.modoModalDoc.set('editar');
  }

  async rotarIne() {
    if (!this.ineSourceFile) return;
    this.ineDetecting.set(true);
    this.errorDoc.set('');
    try {
      const rotated = await this.ineImageScanner.rotar(this.ineSourceFile, 90);
      await this.prepararImagenIne(rotated);
    } catch {
      this.errorDoc.set('No se pudo rotar la fotografía.');
    } finally {
      this.ineDetecting.set(false);
    }
  }

  moverLineaIne(borde: 'superior' | 'derecho' | 'inferior' | 'izquierdo', event: PointerEvent) {
    const target = event.currentTarget as HTMLElement;
    if (event.type === 'pointerdown') {
      const rect = target.closest('.ine-editor-stage')?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height || this.ineCorners().length !== 4) return;
      this.ineLineDrag = {
        borde, pointerId: event.pointerId, inicioX: event.clientX, inicioY: event.clientY,
        ancho: rect.width, alto: rect.height, esquinas: this.ineCorners().map(corner => ({ ...corner }))
      };
      target.setPointerCapture?.(event.pointerId);
      event.preventDefault();
      return;
    }
    const drag = this.ineLineDrag;
    if (!drag || drag.borde !== borde || drag.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      this.ineLineDrag = null;
      return;
    }
    const horizontal = borde === 'superior' || borde === 'inferior';
    const inicial = horizontal
      ? drag.esquinas[borde === 'superior' ? 0 : 2].y
      : drag.esquinas[borde === 'izquierdo' ? 0 : 1].x;
    const cambio = horizontal ? (event.clientY - drag.inicioY) / drag.alto : (event.clientX - drag.inicioX) / drag.ancho;
    this.ajustarBordeIne(borde, inicial + cambio, drag.esquinas);
  }

  ajustarLineaIneConTeclado(borde: 'superior' | 'derecho' | 'inferior' | 'izquierdo', event: KeyboardEvent) {
    const horizontal = borde === 'superior' || borde === 'inferior';
    const disminuir = horizontal ? event.key === 'ArrowUp' : event.key === 'ArrowLeft';
    const aumentar = horizontal ? event.key === 'ArrowDown' : event.key === 'ArrowRight';
    if (!disminuir && !aumentar) return;
    const esquinas = this.ineCorners();
    if (esquinas.length !== 4) return;
    const actual = horizontal ? esquinas[borde === 'superior' ? 0 : 2].y : esquinas[borde === 'izquierdo' ? 0 : 1].x;
    this.ajustarBordeIne(borde, actual + (aumentar ? .01 : -.01), esquinas);
    event.preventDefault();
  }

  private ajustarBordeIne(borde: 'superior' | 'derecho' | 'inferior' | 'izquierdo', valor: number, esquinas: IneScannerPoint[]) {
    const izquierda = esquinas[0].x, derecha = esquinas[1].x;
    const arriba = esquinas[0].y, abajo = esquinas[2].y;
    if (borde === 'superior') valor = Math.max(0, Math.min(abajo - .02, valor));
    if (borde === 'inferior') valor = Math.min(1, Math.max(arriba + .02, valor));
    if (borde === 'izquierdo') valor = Math.max(0, Math.min(derecha - .02, valor));
    if (borde === 'derecho') valor = Math.min(1, Math.max(izquierda + .02, valor));
    this.ineCorners.set(esquinas.map((corner, index) => {
      if ((borde === 'superior' && index < 2) || (borde === 'inferior' && index >= 2)) return { ...corner, y: valor };
      if ((borde === 'izquierdo' && (index === 0 || index === 3)) || (borde === 'derecho' && (index === 1 || index === 2))) return { ...corner, x: valor };
      return { ...corner };
    }));
  }

  moverEsquinaIne(index: number, event: PointerEvent) {
    if (event.type === 'pointerdown') {
      this.draggedIneCorner = index;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      event.preventDefault();
    }
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      this.draggedIneCorner = null;
      return;
    }
    if (this.draggedIneCorner === null) return;
    const stage = (event.currentTarget as HTMLElement).closest('.ine-editor-stage') as HTMLElement | null;
    const rect = stage?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const point = {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    };
    this.ineCorners.update(corners => corners.map((corner, cornerIndex) =>
      cornerIndex === this.draggedIneCorner ? point : corner));
    this.ineFrameAnalysis.update(analysis => analysis
      ? { ...analysis, ready: false, hint: 'Encuadre ajustado manualmente. Revisa las cuatro esquinas.' }
      : analysis);
  }

  inePolygonPoints(): string {
    return this.ineCorners().map(point => `${point.x * 100},${point.y * 100}`).join(' ');
  }

  async iniciarCamaraDoc() {
    this.detenerCamaraDoc();
    this.modoModalDoc.set('camara');
    this.errorDoc.set('');
    const generation = ++this.ineCameraGeneration;
    try {
      this.streamDoc = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2560 },
          height: { ideal: 1440 },
          frameRate: { ideal: 30, max: 30 }
        }
      });
      if (generation !== this.ineCameraGeneration || !this.streamDoc) return;

      const videoTrack = this.streamDoc.getVideoTracks()[0];
      if (videoTrack) {
        const capabilities = videoTrack.getCapabilities?.() as (MediaTrackCapabilities & { focusMode?: string[] }) | undefined;
        if (capabilities?.focusMode?.includes('continuous')) {
          await videoTrack.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined);
        }
        const ImageCaptureConstructor = (window as typeof window & {
          ImageCapture?: new (track: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
        }).ImageCapture;
        this.ineImageCapture = ImageCaptureConstructor ? new ImageCaptureConstructor(videoTrack) : null;
      }

      const video = document.getElementById('docVideo') as HTMLVideoElement | null;
      if (!video) throw new Error('No se encontró la vista previa de cámara.');
      video.srcObject = this.streamDoc;
      await this.esperarVideoCamara(video);
      if (generation !== this.ineCameraGeneration || this.modoModalDoc() !== 'camara') return;
      await video.play();
      if (this.modalDocClave() === 'INE') {
        void this.analizarFrameCamaraIne(video);
        this.ineCameraScanTimer = setInterval(() => void this.analizarFrameCamaraIne(video), 700);
      }
    } catch {
      if (generation === this.ineCameraGeneration) {
        this.detenerCamaraDoc();
        this.errorDoc.set('No se pudo acceder a la cámara o el dispositivo no pudo iniciar la captura.');
        this.modoModalDoc.set('opciones');
      }
    }
  }

  async enfocarCamaraDoc(event: MouseEvent) {
    const track = this.streamDoc?.getVideoTracks()[0];
    const video = event.currentTarget as HTMLVideoElement;
    if (!track || !video.videoWidth || !video.videoHeight) return;

    const capabilities = track.getCapabilities?.() as (MediaTrackCapabilities & {
      focusMode?: string[];
      pointsOfInterest?: unknown[];
    }) | undefined;
    if (!capabilities?.pointsOfInterest) return;

    const rect = video.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const constraint = {
      focusMode: capabilities.focusMode?.includes('single-shot') ? 'single-shot' : 'continuous',
      pointsOfInterest: [{ x, y }]
    } as unknown as MediaTrackConstraintSet;
    await track.applyConstraints({ advanced: [constraint] }).catch(() => undefined);
  }

  private async esperarVideoCamara(video: HTMLVideoElement): Promise<void> {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) return;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup();
        reject(new Error('La cámara no produjo video.'));
      }, 8000);
      const loaded = () => {
        if (video.videoWidth === 0 || video.videoHeight === 0) return;
        cleanup();
        resolve();
      };
      const failed = () => {
        cleanup();
        reject(new Error('No se pudo iniciar la vista previa.'));
      };
      const cleanup = () => {
        clearTimeout(timeout);
        video.removeEventListener('loadedmetadata', loaded);
        video.removeEventListener('loadeddata', loaded);
        video.removeEventListener('error', failed);
      };
      video.addEventListener('loadedmetadata', loaded);
      video.addEventListener('loadeddata', loaded);
      video.addEventListener('error', failed);
    });
  }

  private crearEncuadreCamaraIne(
    video: HTMLVideoElement,
    maxDimension?: number,
    encuadreHorizontal = this.isMobile
  ): HTMLCanvasElement {
    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    const targetAspect = 1.586;
    let cropX = 0;
    let cropY = 0;
    let cropWidth = sourceWidth;
    let cropHeight = sourceHeight;

    if (!encuadreHorizontal) {
      cropWidth = sourceWidth;
      cropHeight = sourceHeight;
    } else if (sourceWidth / sourceHeight > targetAspect) {
      cropWidth = sourceHeight * targetAspect;
      cropX = (sourceWidth - cropWidth) / 2;
    } else {
      cropHeight = sourceWidth / targetAspect;
      cropY = (sourceHeight - cropHeight) / 2;
    }

    const scale = maxDimension
      ? Math.min(1, maxDimension / Math.max(cropWidth, cropHeight))
      : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(cropWidth * scale));
    canvas.height = Math.max(1, Math.round(cropHeight * scale));
    canvas.getContext('2d')?.drawImage(
      video, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height
    );
    return canvas;
  }

  private async analizarFrameCamaraIne(video: HTMLVideoElement) {
    if (this.ineCameraScanBusy || video.videoWidth === 0 || video.videoHeight === 0) return;
    this.ineCameraScanBusy = true;
    const generation = this.ineCameraGeneration;
    const canvas = this.crearEncuadreCamaraIne(video, 960, this.isMobile);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78));
    try {
      if (!blob || generation !== this.ineCameraGeneration || this.modoModalDoc() !== 'camara') return;
      const frame = new File([blob], 'ine-camera-frame.jpg', { type: 'image/jpeg' });
      const analysis = await this.ineImageScanner.analizar(frame);
      if (generation !== this.ineCameraGeneration || this.modoModalDoc() !== 'camara') return;

      const previous = this.ineCameraPreviousCorners;
      const stableGeometry = previous.length === 4 && analysis.corners.length === 4
        ? analysis.corners.every((corner, index) =>
            Math.hypot(corner.x - previous[index].x, corner.y - previous[index].y) < 0.035)
        : false;
      this.ineCameraStableFrames = analysis.ready && stableGeometry
        ? Math.min(this.ineCameraStableFrames + 1, 3)
        : 0;
      const smoothedCorners = previous.length === 4
        ? analysis.corners.map((corner, index) => ({
            x: previous[index].x * 0.45 + corner.x * 0.55,
            y: previous[index].y * 0.45 + corner.y * 0.55
          }))
        : analysis.corners;
      this.ineCameraPreviousCorners = smoothedCorners;
      this.ineFrameAnalysis.set({
        ...analysis,
        corners: smoothedCorners,
        ready: this.ineCameraStableFrames >= 2,
        hint: analysis.ready && this.ineCameraStableFrames < 2
          ? 'Mantén la cámara quieta un momento para confirmar el encuadre.'
          : analysis.hint
      });
      this.ineCorners.set(smoothedCorners);
    } catch {
      if (generation === this.ineCameraGeneration) this.ineFrameAnalysis.set(null);
    } finally {
      if (generation === this.ineCameraGeneration) this.ineCameraScanBusy = false;
    }
  }

  async capturarFotoDoc() {
    const video = document.getElementById('docVideo') as HTMLVideoElement | null;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    let blob: Blob | null = null;
    if (this.ineImageCapture) {
      try {
        blob = await this.ineImageCapture.takePhoto();
      } catch {}
    }
    if (!blob) {
      const canvas = this.crearEncuadreCamaraIne(video, undefined, this.isMobile);
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    }
    this.detenerCamaraDoc();
    if (!blob) {
      this.errorDoc.set('No se pudo capturar la imagen. Intenta de nuevo.');
      return;
    }

    const file = new File([blob], `${this.modalDocClave()}.jpg`, { type: 'image/jpeg' });
    if (this.modalDocClave() === 'INE') {
      await this.prepararImagenIne(file);
      return;
    }
    this.docArchivoSeleccionado = file;
    this.docPreviewUrl.set(URL.createObjectURL(blob));
    this.modoModalDoc.set('preview');
  }

  private detenerCamaraDoc() {
    ++this.ineCameraGeneration;
    if (this.ineCameraScanTimer) {
      clearInterval(this.ineCameraScanTimer);
      this.ineCameraScanTimer = null;
    }
    this.ineCameraScanBusy = false;
    this.ineCameraStableFrames = 0;
    this.ineCameraPreviousCorners = [];
    this.ineImageCapture = null;
    this.streamDoc?.getTracks().forEach(t => t.stop());
    const video = document.getElementById('docVideo') as HTMLVideoElement | null;
    if (video) video.srcObject = null;
    this.streamDoc = null;
  }

  cerrarCapturaCamaraDoc() {
    this.paso.set(1);
    this.cerrarModalDoc();
  }

  // ── Edición de imagen del documento ──────────────────────────────────────────────

  rotarDocumento() {
    this.docRotacion.set((this.docRotacion() + 90) % 360);
    this._cropNorm = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
    setTimeout(() => this._actualizarCanvasEdicion(), 0);
  }

  // ── Canvas drag-crop ─────────────────────────────────────────────────────

  private _detectCropHandle(px: number, py: number, cx: number, cy: number, cw: number, ch: number, H: number): string | null {
    const near = (ax: number, ay: number) => Math.abs(px - ax) <= H && Math.abs(py - ay) <= H;
    if (near(cx, cy))           return 'tl';
    if (near(cx + cw, cy))      return 'tr';
    if (near(cx, cy + ch))      return 'bl';
    if (near(cx + cw, cy + ch)) return 'br';
    if (Math.abs(py - cy)       <= H && px >= cx - H && px <= cx + cw + H) return 't';
    if (Math.abs(py - (cy + ch)) <= H && px >= cx - H && px <= cx + cw + H) return 'b';
    if (Math.abs(px - cx)       <= H && py >= cy - H && py <= cy + ch + H) return 'l';
    if (Math.abs(px - (cx + cw)) <= H && py >= cy - H && py <= cy + ch + H) return 'r';
    if (px >= cx && px <= cx + cw && py >= cy && py <= cy + ch) return 'move';
    return null;
  }

  private readonly _cursorMap: Record<string, string> = {
    tl: 'nw-resize', tr: 'ne-resize', bl: 'sw-resize', br: 'se-resize',
    t: 'n-resize', b: 's-resize', l: 'w-resize', r: 'e-resize', move: 'grab'
  };

  cropPointerDown(e: PointerEvent) {
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const H  = Math.max(canvas.width * 0.055, 14);
    const cx = this._cropNorm.x * canvas.width,  cy = this._cropNorm.y * canvas.height;
    const cw = this._cropNorm.w * canvas.width,  ch = this._cropNorm.h * canvas.height;
    const handle = this._detectCropHandle(px, py, cx, cy, cw, ch, H);
    if (!handle) return;
    this._cropDragHandle = handle;
    this._cropDragStart  = { x: px, y: py };
    this._cropNormStart  = { ...this._cropNorm };
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  cropPointerMove(e: PointerEvent) {
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);

    if (this._cropDragHandle) {
      const dx = (px - this._cropDragStart.x) / canvas.width;
      const dy = (py - this._cropDragStart.y) / canvas.height;
      const s = this._cropNormStart;
      const MIN = 0.06;
      let { x, y, w, h } = s;
      switch (this._cropDragHandle) {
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
      this._cropNorm = { x, y, w, h };
      this._actualizarCanvasEdicion();
      const base = this._cursorMap[this._cropDragHandle] ?? 'default';
      this.cropCursor.set(base === 'grab' ? 'grabbing' : base);
    } else {
      const H  = Math.max(canvas.width * 0.055, 14);
      const cx = this._cropNorm.x * canvas.width,  cy = this._cropNorm.y * canvas.height;
      const cw = this._cropNorm.w * canvas.width,  ch = this._cropNorm.h * canvas.height;
      const handle = this._detectCropHandle(px, py, cx, cy, cw, ch, H);
      this.cropCursor.set(handle ? (this._cursorMap[handle] ?? 'default') : 'default');
    }
  }

  cropPointerUp(e: PointerEvent) {
    this._cropDragHandle = null;
    const canvas = e.currentTarget as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (canvas.width / rect.width);
    const py = (e.clientY - rect.top)  * (canvas.height / rect.height);
    const H  = Math.max(canvas.width * 0.055, 14);
    const cx = this._cropNorm.x * canvas.width,  cy = this._cropNorm.y * canvas.height;
    const cw = this._cropNorm.w * canvas.width,  ch = this._cropNorm.h * canvas.height;
    const handle = this._detectCropHandle(px, py, cx, cy, cw, ch, H);
    this.cropCursor.set(handle ? (this._cursorMap[handle] ?? 'default') : 'default');
  }

  private _actualizarCanvasEdicion() {
    const canvas = document.getElementById('docEditCanvas') as HTMLCanvasElement;
    const img = this._docImgEl;
    if (!canvas || !img) return;

    const rot = this.docRotacion();
    const swapped = rot === 90 || rot === 270;
    const rotW = swapped ? img.naturalHeight : img.naturalWidth;
    const rotH = swapped ? img.naturalWidth  : img.naturalHeight;

    const maxW = Math.max((canvas.parentElement?.clientWidth ?? 320) - 2, 120);
    const scale = maxW / rotW;
    const dispW = Math.max(Math.round(rotW * scale), 1);
    const dispH = Math.max(Math.round(rotH * scale), 1);
    canvas.width = dispW;
    canvas.height = dispH;

    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, dispW, dispH);

    // Draw rotated image
    ctx.save();
    ctx.translate(dispW / 2, dispH / 2);
    ctx.rotate(rot * Math.PI / 180);
    ctx.drawImage(img, -(img.naturalWidth * scale) / 2, -(img.naturalHeight * scale) / 2,
                  img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.restore();

    // Crop rect in canvas px
    const cropX = Math.round(this._cropNorm.x * dispW);
    const cropY = Math.round(this._cropNorm.y * dispH);
    const cropW = Math.max(Math.round(this._cropNorm.w * dispW), 10);
    const cropH = Math.max(Math.round(this._cropNorm.h * dispH), 10);

    // Dark overlay OUTSIDE the crop (what gets removed)
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, dispW, cropY);
    ctx.fillRect(0, cropY + cropH, dispW, dispH - cropY - cropH);
    ctx.fillRect(0, cropY, cropX, cropH);
    ctx.fillRect(cropX + cropW, cropY, dispW - cropX - cropW, cropH);

    // Rule-of-thirds grid (inside the crop, what gets kept)
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 0.5;
    for (let i = 1; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(cropX + cropW * i / 3, cropY); ctx.lineTo(cropX + cropW * i / 3, cropY + cropH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cropX, cropY + cropH * i / 3); ctx.lineTo(cropX + cropW, cropY + cropH * i / 3); ctx.stroke();
    }

    // Thick black border (white halo + black on top for contrast on any background)
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 5.5;
    ctx.strokeRect(cropX + 0.5, cropY + 0.5, cropW - 1, cropH - 1);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.strokeRect(cropX + 0.5, cropY + 0.5, cropW - 1, cropH - 1);

    // Corner L-handles
    const CL = Math.max(Math.min(cropW, cropH) * 0.14, 12);
    ctx.lineCap = 'square';
    const corners: [number,number,number,number,number,number][] = [
      [cropX,        cropY,        cropX + CL,         cropY,        cropX,        cropY + CL],
      [cropX + cropW,cropY,        cropX + cropW - CL, cropY,        cropX + cropW,cropY + CL],
      [cropX,        cropY + cropH,cropX + CL,         cropY + cropH,cropX,        cropY + cropH - CL],
      [cropX + cropW,cropY + cropH,cropX + cropW - CL, cropY + cropH,cropX + cropW,cropY + cropH - CL],
    ];
    // White halo behind corners
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 6;
    for (const [x1, y1, x2, y2, x3, y3] of corners) {
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x1, y1); ctx.lineTo(x3, y3); ctx.stroke();
    }
    // Black corners on top
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 4;
    for (const [x1, y1, x2, y2, x3, y3] of corners) {
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x1, y1); ctx.lineTo(x3, y3); ctx.stroke();
    }

    // Edge midpoint handles
    if (cropW > 60 && cropH > 60) {
      const mids: [number,number][] = [
        [cropX + cropW / 2, cropY], [cropX + cropW / 2, cropY + cropH],
        [cropX, cropY + cropH / 2], [cropX + cropW, cropY + cropH / 2],
      ];
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1.5;
      for (const [mx, my] of mids) {
        ctx.beginPath(); ctx.arc(mx, my, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }

    // ── Reducir espacio visual: mostrar solo 50% de las áreas oscuras fuera del recorte ──
    const cssRatio   = maxW / dispW;
    const topTrimCss = Math.round(cropY * 0.5 * cssRatio);
    const showHCss   = Math.round((cropH + dispH) * 0.5 * cssRatio);
    canvas.style.marginTop = `-${topTrimCss}px`;
    const wrap = canvas.parentElement as HTMLElement;
    if (wrap) wrap.style.height = `${showHCss}px`;
  }

  aplicarEdicionDoc() {
    if (this.modalDocClave() === 'INE') {
      if (!this.ineSourceFile || this.ineCorners().length !== 4 || this.ineRectifying()) return;
      const version = ++this.ineTransitionVersion;
      const inicio = Date.now();
      this.ineRectifying.set(true);
      this.ineTransition.set('recuperando');
      this.modoModalDoc.set('procesando');
      this.errorDoc.set('');
      this.ineImageScanner.rectificar(this.ineSourceFile, this.ineCorners()).then(file => {
        if (version !== this.ineTransitionVersion) return;
        this.ineTransitionTimer = setTimeout(() => {
          this.ineTransition.set('listo');
          this.ineTransitionTimer = setTimeout(() => {
            this.ineTransitionTimer = null;
            this.ineRectifying.set(false);
            if (this.ineLado() === 'frente') {
              this.ineTransition.set(null);
              this.ineAnversoFile = file;
              this.ineLado.set('reverso');
              this.ineSourceFile = null;
              this.ineFrameAnalysis.set(null);
              this.ineCorners.set([]);
              this.docArchivoSeleccionado = null;
              const previewUrl = this.docPreviewUrl();
              if (previewUrl?.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
              this.docPreviewUrl.set(null);
              this.modoModalDoc.set('opciones');
              return;
            }
            this.ineReversoFile = file;
            this.docArchivoSeleccionado = file;
            void this.subirIneCompleta(this.ineAnversoFile, file);
          }, 1500);
        }, Math.max(0, 2500 - (Date.now() - inicio)));
      }).catch(error => {
        if (version !== this.ineTransitionVersion) return;
        this.ineRectifying.set(false);
        this.ineTransition.set(null);
        this.modoModalDoc.set('editar');
        this.errorDoc.set(error instanceof Error
          ? error.message
          : 'No se pudo recortar la credencial. Ajusta las esquinas e inténtalo otra vez.');
      });
      return;
    }
    const img = this._docImgEl;
    if (!img) return;

    const rot = this.docRotacion();

    // Step 1: rotate onto intermediate canvas
    const swapped = rot === 90 || rot === 270;
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width  = swapped ? img.naturalHeight : img.naturalWidth;
    rotCanvas.height = swapped ? img.naturalWidth  : img.naturalHeight;
    const rotCtx = rotCanvas.getContext('2d')!;
    rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rotCtx.rotate(rot * Math.PI / 180);
    rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    // Step 2: crop from _cropNorm
    const rw = rotCanvas.width, rh = rotCanvas.height;
    const cropX = Math.round(rw * this._cropNorm.x);
    const cropY = Math.round(rh * this._cropNorm.y);
    const cropW = Math.max(Math.round(rw * this._cropNorm.w), 1);
    const cropH = Math.max(Math.round(rh * this._cropNorm.h), 1);

    // Step 3: HD output (min 1280 px wide)
    const TARGET_W = Math.max(cropW, 1280);
    const upScale  = TARGET_W / cropW;
    const TARGET_H = Math.round(cropH * upScale);

    const outCanvas = document.createElement('canvas');
    outCanvas.width  = TARGET_W;
    outCanvas.height = TARGET_H;
    const outCtx = outCanvas.getContext('2d')!;
    outCtx.filter = 'contrast(1.04) brightness(1.01)';
    outCtx.drawImage(rotCanvas, cropX, cropY, cropW, cropH, 0, 0, TARGET_W, TARGET_H);
    outCtx.filter = 'none';

    outCanvas.toBlob(blob => {
      if (!blob) return;
      const file = new File([blob], `${this.modalDocClave()}.jpg`, { type: 'image/jpeg' });
      this.docArchivoSeleccionado = file;
      this.docPreviewUrl.set(outCanvas.toDataURL('image/jpeg', 0.92));
      this.modoModalDoc.set('preview');
    }, 'image/jpeg', 0.92);
  }

  confirmarSubidaDoc() {
    if (!this.docArchivoSeleccionado) return;
    if (this.modalDocClave() === 'INE') {
      void this.subirIneCompleta();
      return;
    }
    const pid = this.auth.currentUser()?.personaId;
    if (!pid) return;
    this.subiendoDoc.set(true);
    this.errorDoc.set('');
    const clave = this.modalDocClave();

    this.documentoService.subirDocumento(pid, clave, this.docArchivoSeleccionado).subscribe({
      next: () => {
        this.docs.update(list =>
          list.map(d => d.clave === clave ? { ...d, subido: true } : d)
        );
        this.subiendoDoc.set(false);
        this.cerrarModalDoc();
      },
      error: (err) => {
        this.errorDoc.set(err?.error?.mensaje ?? 'Error al subir el documento.');
        this.subiendoDoc.set(false);
      }
    });
  }

  pedirConfirmacionEliminar(clave: string, etiqueta: string) {
    this.modalEliminarClave.set(clave);
    this.modalEliminarEtiqueta.set(etiqueta);
    this.errorEliminar.set('');
    this.modalEliminarAbierto.set(true);
  }

  cerrarModalEliminar() {
    this.modalEliminarAbierto.set(false);
  }

  confirmarEliminarDoc() {
    const pid = this.auth.currentUser()?.personaId;
    if (!pid) return;
    const clave = this.modalEliminarClave();
    this.eliminandoDoc.set(true);
    this.errorEliminar.set('');
    this.documentoService.eliminarDocumento(pid, clave).subscribe({
      next: () => {
        this.docs.update(list =>
          list.map(d => d.clave === clave ? { ...d, subido: false } : d)
        );
        this.eliminandoDoc.set(false);
        this.cerrarModalEliminar();
      },
      error: (err) => {
        this.errorEliminar.set(err?.error?.mensaje ?? 'Error al eliminar el documento.');
        this.eliminandoDoc.set(false);
      }
    });
  }

  // ─── Paso 2 helpers ───────────────────────────────────────────────────────

  seleccionarPlan(plan: Plan, event?: Event) {
    this.planSeleccionado.set(plan);
    (event?.currentTarget as HTMLElement | null)?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
  }

  enfocarDatosMascota() {
    if (this.paso() !== 3 || !this.esMutualistaMascotas()) return;
    document.getElementById('datosMascotaTitulo')?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
  }

  seleccionarFrecuenciaPago(frecuencia: FrecuenciaPago) {
    if (this.tipoPlanActivo() !== 'MUTUALISTA') this.seleccionarTipoPlan('MUTUALISTA');
    this.frecuenciaPago.set(frecuencia);
    const planMutualista = this.planes().find(plan => plan.tipoPlan?.trim().toUpperCase() === 'MUTUALISTA');
    if (!planMutualista) {
      this.planSeleccionado.set(null);
      this.errorMsg.set('No se encontró un plan Mutualista disponible en el catálogo. Recargue la página o contacte al administrador.');
      return;
    }
    this.errorMsg.set('');
    this.seleccionarPlan(planMutualista);
    setTimeout(() => {
      if (this.paso() === 3 && this.tipoPlanActivo() === 'MUTUALISTA') {
        document.getElementById('mutualista-coverage')?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
      }
    });
  }

  esPlanSeleccionado(plan: Plan): boolean {
    return this.planSeleccionado() === plan;
  }

  seleccionarTipoPlan(tipo: PlanTipo) {
    const cambioTipo = this.tipoPlanActivo() !== tipo;
    this.tipoPlanActivo.set(tipo);
    this.tipoPlanMovilSeleccionado.set(tipo);
    if (this.planSeleccionado()?.tipoPlan !== tipo) {
      this.planSeleccionado.set(null);
      this.benefArray.clear();
    }
    if (cambioTipo) this.frecuenciaPago.set(null);
  }

  private static readonly CUOTAS_POR_ANIO: Record<FrecuenciaPago, number> = {
    SEMANAL: 48,
    QUINCENAL: 24,
    MENSUAL: 12,
    ANUAL: 1
  };

  /** Aportación anual del plan mutualista (viene de la base de datos). */
  aportacionAnual(): number {
    return this.planes().find(p => p.tipoPlan?.trim().toUpperCase() === 'MUTUALISTA')?.precioTotal ?? 0;
  }

  /** Monto por cuota según la frecuencia, derivado del precioTotal del plan. */
  cuotaPorFrecuencia(frecuencia: FrecuenciaPago): number {
    return this.aportacionAnual() / CrearContratoComponent.CUOTAS_POR_ANIO[frecuencia];
  }

  montoCuota(plan: Plan): number {
    if (plan.tipoPlan !== 'MUTUALISTA') return plan.mensualidad;
    const frecuencia = this.frecuenciaPago() ?? 'ANUAL';
    return this.cuotaPorFrecuencia(frecuencia);
  }

  precioPlan(plan: Plan): number {
    if (plan.tipoPlan === 'MASCOTAS') {
      // El monto total a liquidar = cuota mensual × duración del contrato
      return plan.mensualidad * plan.duracionMeses;
    }
    if (plan.tipoPlan === 'HUMANOS') {
      const bloques = Math.floor(plan.duracionMeses / 12);
      const porcentaje = plan.incrementoPorcentualAnual && bloques > 0
        ? 10 + (bloques - 1) * 5
        : 0;
      return plan.precioTotal * (1 + porcentaje / 100);
    }
    if (plan.tipoPlan !== 'MUTUALISTA') return plan.precioTotal;
    const frecuencia = this.frecuenciaPago() ?? 'ANUAL';
    return this.cuotaPorFrecuencia(frecuencia) * CrearContratoComponent.CUOTAS_POR_ANIO[frecuencia];
  }

  frecuenciaTexto(frecuencia: FrecuenciaPago = this.frecuenciaPago() ?? 'ANUAL'): string {
    return { SEMANAL: 'semana', QUINCENAL: 'quincena', MENSUAL: 'mes', ANUAL: 'año' }[frecuencia];
  }

  // ─── Paso 3 helpers ───────────────────────────────────────────────────────

  agregarBeneficiarioForm() {
    if (this.benefArray.length >= this.maxBeneficiarios()) return;
    if (this.esPrevisionMascotas()) {
      this.benefArray.push(this.fb.group({
        nombre: ['', [Validators.required, Validators.pattern(/\S/) ]],
        caracteristicas: ['', [Validators.required, Validators.pattern(/\S/) ]],
        foto: [null, Validators.required],
        peso: [null, [Validators.required, Validators.min(Number.MIN_VALUE)]],
        raza: ['', [Validators.required, Validators.pattern(/\S/) ]],
        edad: [null, [Validators.required, Validators.min(0), Validators.max(100)]],
        fotoUrl: ['']
      }));
      return;
    }
    this.benefArray.push(this.fb.group({
      nombre:              ['', Validators.required],
      apPaterno:           ['', Validators.required],
      apMaterno:           ['', Validators.required],
      fechaNacimiento:     ['', Validators.required],
      telefono:            ['', Validators.pattern(/^\d{10}$/)],
      parentescoId:        [null, Validators.required],
      porcentajeCobertura: [100, [Validators.required, Validators.min(1), Validators.max(100)]]
    }));
  }

  seleccionarFotoBeneficiario(i: number, event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) {
      this.errorMsg.set('La fotografía debe ser JPG, JPEG o PNG.');
      return;
    }
    const g = this.benefArray.at(i) as FormGroup;
    g.get('foto')?.setValue(file);
    g.get('foto')?.markAsDirty();
  }

  eliminarBeneficiario(i: number) {
    this.benefArray.removeAt(i);
  }

  ngOnDestroy() {
    this.cancelarTransicionIne();
    this._detenerCamaraVideo();
  }

  // ─── Navegación ───────────────────────────────────────────────────────────

  puedeVolverAPaso(destino: 1 | 2 | 3 | 4): boolean {
    return destino < this.paso() && !this.loading() && !this.errorElegibilidad()
      && !this.successMsg() && !this.guardando() && !this.subiendoVideo()
      && !this.modalDocAbierto() && !this.modalEliminarAbierto();
  }

  volverAPaso(destino: 1 | 2 | 3 | 4) {
    if (!this.puedeVolverAPaso(destino)) return;
    this.errorMsg.set('');
    if (this.paso() === 2) {
      if (this.videoEstado() === 'grabando' && this.mediaRecorder) {
        this.mediaRecorder.onstop = null;
        this.videoEstado.set('listo');
      }
      this._detenerCamaraVideo();
    }
    this.paso.set(destino);
    if (destino === 3) this.desplazarAlInicio();
    if (destino === 2) this.mostrarVideoConsentimiento();
  }

  private irAlPasoPlanes() {
    this.tipoPlanActivo.set(null);
    this.tipoPlanMovilSeleccionado.set(null);
    this.planSeleccionado.set(null);
    this.frecuenciaPago.set(null);
    this.paso.set(3);
    this.desplazarAlInicio();
  }

  private desplazarAlInicio() {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }

  private mostrarVideoConsentimiento() {
    if (this.isMobile) {
      setTimeout(() => {
        if (this.paso() === 2) document.getElementById('videoConsentimientoTitulo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    }
    if (this.videoEstado() === 'detenido' && this.videoUrl()) {
      setTimeout(() => {
        if (this.paso() !== 2) return;
        const video = document.getElementById('videoConsentimiento') as HTMLVideoElement | null;
        if (video && this.videoUrl()) {
          video.srcObject = null;
          video.src = this.videoUrl()!;
          video.muted = false;
          video.load();
        }
      });
    } else if (!this.videoSubido()) {
      this._iniciarCamaraVideo();
    }
  }

  irPaso2() {
    this.errorMsg.set('');
    if (!this.puedeContinuarDocumentos()) {
      this.errorMsg.set('Carga la INE para continuar.');
      return;
    }
    this.paso.set(2);
    this.mostrarVideoConsentimiento();
  }

  private async subirIneCompleta(anversoSeleccionado?: File | null, reversoSeleccionado?: File | null): Promise<void> {
    const personaId = this.persona()?.id;
    const anverso = anversoSeleccionado ?? this.ineAnversoFile;
    const reverso = reversoSeleccionado ?? this.ineReversoFile;
    if (!personaId) {
      this.ineTransition.set(null);
      this.modoModalDoc.set('editar');
      this.errorDoc.set('No se encontró el expediente de la persona. Vuelve a abrir el paso de documentos.');
      return;
    }
    if (!anverso) {
      this.ineLado.set('frente');
      this.errorDoc.set('Falta capturar y confirmar el anverso.');
      this.modoModalDoc.set('opciones');
      return;
    }
    if (!reverso) {
      this.ineLado.set('reverso');
      this.errorDoc.set('Falta capturar y confirmar el reverso.');
      this.modoModalDoc.set('opciones');
      return;
    }

  const version = this.ineTransitionVersion;
    this.subiendoDoc.set(true);
    this.errorDoc.set('');
    this.documentoService.subirIne(personaId, anverso, reverso).subscribe({
      next: () => {
        this.docs.update(list => list.map(doc => doc.clave === 'INE' ? { ...doc, subido: true } : doc));
        this.subiendoDoc.set(false);
        if (version !== this.ineTransitionVersion) return;
        this.paso.set(1);
        this.cerrandoModalDoc.set(true);
        this.ineTransitionTimer = setTimeout(() => this.cerrarModalDoc(), 320);
      },
      error: () => {
        this.subiendoDoc.set(false);
        if (version !== this.ineTransitionVersion) return;
        this.ineTransition.set(null);
        this.modoModalDoc.set('editar');
        this.errorDoc.set('No se pudieron guardar ambas caras de la INE. Inténtalo de nuevo.');
      }
    });
  }

  irPaso3() {
    this.errorMsg.set('');
    if (!this.videoSubido()) {
      this.errorMsg.set('Por favor, grabe y suba su video de consentimiento antes de continuar.');
      return;
    }
    this._detenerCamaraVideo();
    this.irAlPasoPlanes();
  }

  omitirVideoConsentimiento() {
    this.errorMsg.set('');
    this.errorVideo.set('');
    this.videoCameraVersion++;
    this.solicitandoVideo.set(false);
    if (this.videoCountdownTimer) {
      clearInterval(this.videoCountdownTimer);
      this.videoCountdownTimer = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.stop();
    }
    this.mediaRecorder = null;
    if (this.videoStream) {
      this.videoStream.getTracks().forEach(track => track.stop());
      this.videoStream = null;
    }
    if (this.videoUrl()) URL.revokeObjectURL(this.videoUrl()!);
    this.videoUrl.set(null);
    this.videoBlob.set(null);
    this.videoChunks = [];
    this.videoSubido.set(false);
    this.videoEstado.set('listo');
    this.segundosRestantes.set(30);
    this.irAlPasoPlanes();
  }

  irPaso4() {
    this.errorMsg.set('');
    const plan = this.planSeleccionado();
    if (!plan) {
      this.errorMsg.set('Seleccione un plan funerario antes de continuar.');
      return;
    }
    if (!this.esTipoMascotas(plan.tipoPlan) && !this.todosDocsSubidos()) {
      this.errorMsg.set('Complete los documentos del titular para planes humanos o mutualistas.');
      this.paso.set(1);
      return;
    }
    if (this.esMutualistaMascotas() && !this.validarMascota()) return;
    this.paso.set(4);
  }

  volverDesdeVideo() {
    this._detenerCamaraVideo();
    this.videoEstado.set('listo');
    if (this.videoUrl()) { URL.revokeObjectURL(this.videoUrl()!); }
    this.videoUrl.set(null);
    this.videoBlob.set(null);
    this.videoSubido.set(false);
    this.segundosRestantes.set(30);
    this.paso.set(1);
  }

  // ─── Video de consentimiento ──────────────────────────────────────────────

  async _iniciarCamaraVideo() {
    const version = ++this.videoCameraVersion;
    this.errorVideo.set('');
    this.permisoVideoRequerido.set(false);
    this.solicitandoVideo.set(true);
    this.videoEstado.set('listo');
    this.videoUrl.set(null);
    this.videoBlob.set(null);
    this.videoSubido.set(false);
    this.videoChunks = [];
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Para usar la cámara y el micrófono, abra la página mediante HTTPS en un navegador compatible.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true
      });
      if (version !== this.videoCameraVersion || this.paso() !== 2) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.videoStream = stream;
      setTimeout(() => {
        if (version !== this.videoCameraVersion || this.paso() !== 2) return;
        const v = document.getElementById('videoConsentimiento') as HTMLVideoElement;
        if (v) { v.srcObject = this.videoStream; v.muted = true; v.play(); }
      }, 200);
    } catch (error) {
      if (version === this.videoCameraVersion && this.paso() === 2) {
        this.permisoVideoRequerido.set(true);
        this.errorVideo.set(error instanceof Error && error.name === 'Error'
          ? error.message
          : 'No se pudo acceder a la cámara o al micrófono. Permita ambos permisos en la configuración del navegador y vuelva a intentarlo.');
      }
    } finally {
      if (version === this.videoCameraVersion) this.solicitandoVideo.set(false);
    }
  }

  _detenerCamaraVideo() {
    this.videoCameraVersion++;
    this.solicitandoVideo.set(false);
    if (this.videoCountdownTimer) { clearInterval(this.videoCountdownTimer); this.videoCountdownTimer = null; }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') this.mediaRecorder.stop();
    if (this.videoStream) { this.videoStream.getTracks().forEach(t => t.stop()); this.videoStream = null; }
  }

  iniciarGrabacion() {
    if (!this.videoStream) return;
    this.videoChunks = [];
    this.segundosRestantes.set(30);
    this.errorVideo.set('');
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : MediaRecorder.isTypeSupported('video/mp4') ? 'video/mp4' : '';
    this.mediaRecorder = new MediaRecorder(this.videoStream, mimeType ? { mimeType } : {});
    this.mediaRecorder.ondataavailable = e => { if (e.data.size > 0) this.videoChunks.push(e.data); };
    this.mediaRecorder.onstop = () => {
      const type = this.mediaRecorder?.mimeType || this.videoChunks[0]?.type || 'video/webm';
      const blob = new Blob(this.videoChunks, { type });
      this.videoBlob.set(blob);
      const url = URL.createObjectURL(blob);
      this.videoUrl.set(url);
      this.videoEstado.set('detenido');
      const v = document.getElementById('videoConsentimiento') as HTMLVideoElement;
      if (v) { v.srcObject = null; v.src = url; v.muted = false; v.load(); }
    };
    this.mediaRecorder.start(500);
    this.videoEstado.set('grabando');
    this.videoCountdownTimer = setInterval(() => {
      const s = this.segundosRestantes() - 1;
      if (s <= 0) { this.detenerGrabacion(); }
      else { this.segundosRestantes.set(s); }
    }, 1000);
  }

  detenerGrabacion() {
    if (this.videoCountdownTimer) { clearInterval(this.videoCountdownTimer); this.videoCountdownTimer = null; }
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') this.mediaRecorder.stop();
  }

  regrabarVideo() {
    if (this.videoUrl()) { URL.revokeObjectURL(this.videoUrl()!); }
    this.videoUrl.set(null);
    this.videoBlob.set(null);
    this.videoSubido.set(false);
    this.segundosRestantes.set(30);
    this.videoChunks = [];
    this.videoEstado.set('listo');
    setTimeout(() => {
      const v = document.getElementById('videoConsentimiento') as HTMLVideoElement;
      if (v && this.videoStream && this.videoStream.getTracks().every(t => t.readyState === 'live')) {
        v.srcObject = this.videoStream; v.src = ''; v.muted = true; v.play();
      } else {
        this._iniciarCamaraVideo();
      }
    }, 100);
  }

  subirVideoConsentimiento() {
    const blob = this.videoBlob();
    const pid = this.persona()?.id;
    if (!blob || !pid) return;
    this.subiendoVideo.set(true);
    this.errorVideo.set('');
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const file = new File([blob], `video_consent.${ext}`, { type: blob.type || 'video/webm' });
    const form = new FormData();
    form.append('video', file, file.name);
    this.http.post<{ url: string }>(
      `${environment.apiUrl}/documentos/persona/${pid}/video-consentimiento`, form
    ).subscribe({
      next: () => { this.videoSubido.set(true); this.subiendoVideo.set(false); },
      error: err => {
        this.errorVideo.set(err?.error?.error ?? 'Error al subir el video. Intente de nuevo.');
        this.subiendoVideo.set(false);
      }
    });
  }

  // ─── Terminar contrato ────────────────────────────────────────────────────

  terminarContrato() {
    this.errorMsg.set('');
    const planElegido = this.planSeleccionado();
    if (!planElegido) {
      this.errorMsg.set('Seleccione un plan antes de continuar.');
      return;
    }
    if (this.esMutualistaMascotas() && !this.validarMascota()) {
      this.irAlPasoPlanes();
      return;
    }
    if (!this.esTipoMascotas(planElegido.tipoPlan)) {
      const fechaNacimiento = this.persona()?.fechaNacimiento;
      if (!fechaNacimiento) {
        this.errorMsg.set('Registre su fecha de nacimiento en Mis Datos antes de contratar este plan.');
        return;
      }
      const born = new Date(fechaNacimiento);
      const now = new Date();
      let age = now.getFullYear() - born.getFullYear();
      const monthDelta = now.getMonth() - born.getMonth();
      if (monthDelta < 0 || (monthDelta === 0 && now.getDate() < born.getDate())) age--;
      if (age >= 65) {
        this.errorMsg.set('Los planes de previsión humana y mutualista están disponibles hasta los 64 años 11 meses.');
        return;
      }
    }
    const errBenef = this.esMutualistaMascotas() ? null : this._validarBeneficiarios();
    if (errBenef) {
      this.errorMsg.set(errBenef);
      setTimeout(() => {
        const el = document.querySelector('.wizard-alert.danger') as HTMLElement;
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 50);
      return;
    }
    const plan = this.planSeleccionado()!;
    const pid = this.persona()!.id;
    const hoy = this.fechaInicio();

    this.guardando.set(true);
    this.contratoService.crear({
      personaId: pid,
      planId: plan.id,
      fechaInicio: hoy,
      precioContratado: this.precioPlan(plan),
      mensualidadPactada: this.montoCuota(plan),
      frecuenciaPago: plan.tipoPlan === 'MUTUALISTA' ? this.frecuenciaPago() ?? 'ANUAL' : 'MENSUAL',
      ...(this.esMutualistaMascotas() ? { mascota: this.mascotaForm.getRawValue() } : {})
    }).pipe(
      switchMap(contrato => {
        if (plan.tipoPlan === 'MUTUALISTA_MASCOTAS') return of({ contrato, benefs: [] });
        const validos = this.benefArray.controls
          .filter((g: any) => g.get('nombre')?.value?.trim())
          .map((g: any) => g.value);

        if (validos.length === 0) return of({ contrato, benefs: [] });

        const reqs = validos.map(b => {
          if (plan.tipoPlan === 'MASCOTAS') {
            const foto = b.foto as File | null;
            if (!foto) return of(null);
            return this.contratoService.subirFotoBeneficiarioMascota(contrato.id, foto).pipe(
              switchMap(({ url }) => this.contratoService.agregarBeneficiario(contrato.id, {
                nombre: b.nombre,
                apPaterno: 'Mascota',
                caracteristicas: b.caracteristicas,
                fotoUrl: url,
                peso: +b.peso,
                raza: b.raza,
                edad: +b.edad,
                porcentajeCobertura: 100
              })),
              catchError(() => of(null))
            );
          }
          return this.contratoService.agregarBeneficiario(contrato.id, {
            nombre:              b.nombre,
            apPaterno:           b.apPaterno,
            apMaterno:           b.apMaterno || undefined,
            fechaNacimiento:     b.fechaNacimiento || undefined,
            telefono:            b.telefono || undefined,
            parentescoId:        +b.parentescoId,
            porcentajeCobertura: +b.porcentajeCobertura
          }).pipe(catchError(() => of(null)));
        });
        return forkJoin(reqs).pipe(
          switchMap(benefs => of({ contrato, benefs }))
        );
      }),
      switchMap(({ contrato }) =>
        this.contratoService.enviarPdf(contrato.id).pipe(
          catchError(() => of(null)),
          switchMap(() => of(contrato))
        )
      )
    ).subscribe({
      next: (contrato) => {
        this.guardando.set(false);
        this.successMsg.set(`¡Contrato ${contrato.numeroContrato} creado exitosamente! Se ha enviado una copia al correo registrado.`);
        setTimeout(() => this.router.navigate(['/portal/plan-funerario']), 3500);
      },
      error: (err) => {
        this.guardando.set(false);
        this.errorMsg.set(err?.error?.mensaje ?? 'Ocurrió un error al crear el contrato. Intente de nuevo.');
      }
    });
  }

  private _validarBeneficiarios(): string | null {
    if (this.esPrevisionMascotas()) {
      for (let i = 0; i < this.benefArray.length; i++) {
        const g = this.benefArray.at(i) as FormGroup;
        const n = (idx: string) => g.get(idx)?.value;
        if (!n('nombre')?.trim()) return `Mascota beneficiaria ${i + 1}: el nombre es requerido.`;
        if (!n('caracteristicas')?.trim()) return `Mascota beneficiaria ${i + 1}: las características son requeridas.`;
        if (!n('foto')) return `Mascota beneficiaria ${i + 1}: la fotografía es requerida.`;
        if (!n('peso') || +n('peso') <= 0) return `Mascota beneficiaria ${i + 1}: el peso debe ser mayor que cero.`;
        if (!n('raza')?.trim()) return `Mascota beneficiaria ${i + 1}: la raza es requerida.`;
        if (n('edad') === null || n('edad') === '' || +n('edad') < 0) return `Mascota beneficiaria ${i + 1}: la edad es requerida.`;
      }
      return null;
    }
    for (let i = 0; i < this.benefArray.length; i++) {
      const g = this.benefArray.at(i) as FormGroup;
      const n = (idx: string) => g.get(idx)?.value;

      // Omitir slots completamente vacíos (el usuario no los llenó)
      if (!n('nombre')?.trim()) continue;

      if (!n('apPaterno')?.trim())  return `Beneficiario ${i + 1}: el apellido paterno es requerido.`;
      if (!n('apMaterno')?.trim())  return `Beneficiario ${i + 1}: el apellido materno es requerido.`;
      const fechaNac = n('fechaNacimiento') as string | null;
      if (!fechaNac)                return `Beneficiario ${i + 1}: la fecha de nacimiento es requerida.`;
      if (!n('parentescoId'))       return `Beneficiario ${i + 1}: el parentesco es requerido.`;

      // Validar teléfono: si se ingresó, debe tener exactamente 10 dígitos
      const telefono = (n('telefono') as string | null)?.trim() ?? '';
      if (telefono && !/^\d{10}$/.test(telefono)) {
        return `Beneficiario ${i + 1}: el teléfono debe tener exactamente 10 dígitos.`;
      }

      // Validación de edad para Hijo(a)
      const parentescoId = +n('parentescoId');
      const parentesco = this.parentescos().find(p => p.id === parentescoId);
      if (parentesco?.clave === 'HIJO') {
        const born = new Date(fechaNac + 'T00:00:00');
        const now  = new Date();
        let age = now.getFullYear() - born.getFullYear();
        const dm = now.getMonth() - born.getMonth();
        if (dm < 0 || (dm === 0 && now.getDate() < born.getDate())) age--;
        if (age > 21) {
          return `Beneficiario ${i + 1}: el Hijo(a) tiene ${age} años. Solo se permiten hijos de hasta 21 años.`;
        }
      }
    }
    return null;
  }

  formatMoney(n: number): string {
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(n);
  }

  get benefControls(): FormGroup[] {
    return this.benefArray.controls as FormGroup[];
  }
}
