import { Component, inject, signal, computed, OnInit } from '@angular/core';
import { ReactiveFormsModule, FormsModule, FormBuilder, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { forkJoin, of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { Beneficiario } from '../../core/models/beneficiario.model';
import { BeneficiarioRequest, ContratoResponse, esContratoMutualistaMascotas } from '../../core/models/contrato.model';
import { MascotaContratoComponent } from '../../shared/mascota-contrato/mascota-contrato';
import { ContratoService } from '../../core/services/contrato.service';
import { BeneficiarioService } from '../../core/services/beneficiario.service';
import { AuthService } from '../../core/services/auth.service';
import { ErrorAlertComponent } from '../../shared/error-alert/error-alert';
import { ContratoSeleccionService } from '../../core/services/contrato-seleccion.service';

interface Parentesco {
  id: number;
  clave: string;
  nombre: string;
}

@Component({
  selector: 'app-beneficiarios',
  imports: [ReactiveFormsModule, FormsModule, MascotaContratoComponent, ErrorAlertComponent],
  templateUrl: './beneficiarios.html'
})
export class BeneficiariosComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly contratoService = inject(ContratoService);
  private readonly beneficiarioService = inject(BeneficiarioService);
  private readonly contratoSeleccion = inject(ContratoSeleccionService);
  private readonly fb = inject(FormBuilder);

  private readonly AVATAR_COLORS = ['av-azul', 'av-verde', 'av-morado', 'av-amarillo'];

  readonly beneficiarios = signal<Beneficiario[]>([]);
  readonly parentescos   = signal<Parentesco[]>([]);
  readonly contrato      = signal<ContratoResponse | null>(null);
  /** Todos los contratos vigentes del cliente (para el selector multi-plan). */
  readonly contratos     = signal<ContratoResponse[]>([]);
  readonly loading       = signal(true);
  readonly errorMsg      = signal('');
  readonly successMsg    = signal('');
  readonly mostrarModal        = signal(false);
  readonly mostrarModalEditar  = signal(false);
  readonly mostrarConfEliminar = signal(false);
  readonly guardando           = signal(false);
  readonly guardandoEdicion    = signal(false);
  readonly eliminando          = signal(false);
  readonly fotoMascotaPreview = signal<string | null>(null);
  readonly subiendoFotoMascota = signal(false);
  readonly fotoMascotaCacheKey = signal(0);
  readonly maxBeneficiarios = signal<number>(0);
  readonly esMascotas = computed(() => esContratoMutualistaMascotas(this.contrato()));
  readonly esPrevisionMascotas = computed(() => this.contrato()?.tipoPlan === 'MASCOTAS');
  readonly limitAlcanzado   = computed(() =>
    this.esMascotas() || (this.maxBeneficiarios() > 0 && this.beneficiarios().length >= this.maxBeneficiarios())
  );
  private contratoId: number | null = null;
  private beneficiarioEditandoId: number | null = null;
  private beneficiarioAEliminarId: number | null = null;
  private fotoMascotaSeleccionada: File | null = null;
  private fotoMascotaPreviewBlob: string | null = null;
  readonly beneficiarioAEliminarNombre = signal('');

  readonly form = this.fb.group({
    nombre:              ['', Validators.required],
    apPaterno:           ['', Validators.required],
    apMaterno:           [''],
    parentescoId:        [null as number | null, Validators.required],
    fechaNacimiento:     [''],
    telefono:            ['', Validators.pattern(/^\d{10}$/)],
    correo:              ['', Validators.email],
    porcentajeCobertura: [100 as number | null, [Validators.required, Validators.min(1), Validators.max(100)]]
  });

  readonly formEditar = this.fb.group({
    nombre:              ['', Validators.required],
    apPaterno:           ['', Validators.required],
    apMaterno:           [''],
    parentescoId:        [null as number | null, Validators.required],
    fechaNacimiento:     [''],
    telefono:            ['', Validators.pattern(/^\d{10}$/)],
    correo:              ['', Validators.email],
    porcentajeCobertura: [null as number | null, [Validators.required, Validators.min(1), Validators.max(100)]],
    caracteristicas:     ['', Validators.required],
    peso:                [null as number | null, [Validators.required, Validators.min(Number.MIN_VALUE)]],
    raza:                ['', Validators.required],
    edad:                [null as number | null, [Validators.required, Validators.min(0), Validators.max(100)]],
    fotoUrl:             ['']
  });

  ngOnInit() {
    const pid = this.auth.currentUser()?.personaId;
    if (!pid) { this.loading.set(false); return; }

    forkJoin({
      contratos:   this.contratoService.listarPorPersona(pid).pipe(catchError(() => of([]))),
      parentescos: this.http.get<Parentesco[]>(`${environment.apiUrl}/catalogos/parentescos`).pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ contratos, parentescos }) => {
        this.parentescos.set(parentescos as Parentesco[]);
        const vigentes = (contratos as ContratoResponse[]).filter(c => c.estadoClave === 'VIGENTE' || c.activo);
        this.contratos.set(vigentes);
        const inicial = this.contratoSeleccion.obtener(pid, vigentes);
        if (inicial) this.aplicarContrato(inicial);
        else this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Cambia el contrato/plan seleccionado y recarga sus beneficiarios. */
  seleccionarContrato(contratoId: number) {
    const sel = this.contratos().find(c => c.id === contratoId);
    if (!sel || sel.id === this.contrato()?.id) return;
    this.contratoSeleccion.guardar(this.auth.currentUser()?.personaId ?? 0, sel.id);
    this.aplicarContrato(sel);
  }

  private aplicarContrato(c: ContratoResponse) {
    this.loading.set(true);
    this.contrato.set(c);
    this.contratoId = c.id;
    this.mostrarModal.set(false);
    this.mostrarModalEditar.set(false);
    if (esContratoMutualistaMascotas(c)) {
      this.maxBeneficiarios.set(0);
      this.beneficiarios.set([]);
      this.loading.set(false);
      return;
    }
    this.maxBeneficiarios.set(c.planNumeroBeneficiarios ?? 0);
    this.beneficiarioService.listarPorContrato(c.id).pipe(catchError(() => of([])))
      .subscribe({
        next:  (benefs) => { this.beneficiarios.set(benefs as Beneficiario[]); this.loading.set(false); },
        error: ()       => this.loading.set(false)
      });
  }

  abrirEditar(b: Beneficiario) {
    this.beneficiarioEditandoId = b.id;
    this.errorMsg.set('');
    this.fotoMascotaSeleccionada = null;
    this.fotoMascotaPreviewBlob = null;
    const fotoActual = this.urlMascota(b.fotoUrl);
    this.fotoMascotaPreview.set(this.esPrevisionMascotas() && fotoActual
      ? `${fotoActual}${fotoActual.includes('?') ? '&' : '?'}v=${Date.now()}`
      : null);
    this.formEditar.reset({
      nombre:              b.nombre              ?? b.nombreCompleto ?? '',
      apPaterno:           b.apPaterno           ?? (this.esPrevisionMascotas() ? 'Mascota' : ''),
      apMaterno:           b.apMaterno           ?? '',
      parentescoId:        b.parentescoId        ?? null,
      fechaNacimiento:     '',
      telefono:            b.telefono            ?? '',
      correo:              b.correo              ?? '',
      porcentajeCobertura: b.porcentajeCobertura ?? 100,
      caracteristicas:     b.caracteristicas     ?? '',
      peso:                b.peso                ?? null,
      raza:                b.raza                ?? '',
      edad:                b.edad                ?? null,
      fotoUrl:             b.fotoUrl             ?? ''
    });
    if (this.esPrevisionMascotas()) {
      this.formEditar.controls.apPaterno.clearValidators();
      this.formEditar.controls.parentescoId.clearValidators();
      this.formEditar.controls.porcentajeCobertura.clearValidators();
      this.formEditar.controls.caracteristicas.setValidators(Validators.required);
      this.formEditar.controls.peso.setValidators([Validators.required, Validators.min(Number.MIN_VALUE)]);
      this.formEditar.controls.raza.setValidators(Validators.required);
      this.formEditar.controls.edad.setValidators([Validators.required, Validators.min(0), Validators.max(100)]);
    } else {
      this.formEditar.controls.apPaterno.setValidators(Validators.required);
      this.formEditar.controls.parentescoId.setValidators(Validators.required);
      this.formEditar.controls.porcentajeCobertura.setValidators([Validators.required, Validators.min(1), Validators.max(100)]);
      this.formEditar.controls.caracteristicas.clearValidators();
      this.formEditar.controls.peso.clearValidators();
      this.formEditar.controls.raza.clearValidators();
      this.formEditar.controls.edad.clearValidators();
    }
    this.formEditar.updateValueAndValidity();
    this.mostrarModalEditar.set(true);
  }

  cerrarEditar() {
    this.mostrarModalEditar.set(false);
    this.formEditar.reset();
    this.beneficiarioEditandoId = null;
    this.fotoMascotaSeleccionada = null;
    this.limpiarPreviewBlob();
    this.fotoMascotaPreview.set(null);
  }

  urlMascota(url?: string, cacheKey = 0): string | null {
    if (!url) return null;
    let fullUrl: string;
    if (/^https?:\/\//.test(url)) {
      fullUrl = url;
    } else {
      const apiBase = environment.apiUrl.replace(/\/api$/, '');
      fullUrl = `${apiBase}${url.startsWith('/') ? '' : '/'}${url}`;
    }
    if (!cacheKey) return fullUrl;
    return `${fullUrl}${fullUrl.includes('?') ? '&' : '?'}v=${cacheKey}`;
  }

  seleccionarFotoMascota(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!/^image\/((jpeg)|(jpg)|(png))$/.test(file.type)) {
      this.errorMsg.set('La fotografía debe ser JPG, JPEG o PNG.');
      input.value = '';
      return;
    }
    this.limpiarPreviewBlob();
    this.fotoMascotaSeleccionada = file;
    this.fotoMascotaPreviewBlob = URL.createObjectURL(file);
    this.fotoMascotaPreview.set(this.fotoMascotaPreviewBlob);
  }

  private limpiarPreviewBlob() {
    if (this.fotoMascotaPreviewBlob) {
      URL.revokeObjectURL(this.fotoMascotaPreviewBlob);
      this.fotoMascotaPreviewBlob = null;
    }
  }

  guardarEdicion() {
    if (this.formEditar.invalid) { this.formEditar.markAllAsTouched(); return; }
    if (!this.contratoId || !this.beneficiarioEditandoId) return;
    this.guardandoEdicion.set(true);
    this.errorMsg.set('');
    const v = this.formEditar.getRawValue();
    const req: BeneficiarioRequest = {
      nombre:              v.nombre!,
      apPaterno:           v.apPaterno || (this.esPrevisionMascotas() ? 'Mascota' : ''),
      apMaterno:           v.apMaterno        || undefined,
      fechaNacimiento:     v.fechaNacimiento  || undefined,
      telefono:            v.telefono         || undefined,
      correo:              v.correo           || undefined,
      parentescoId:        v.parentescoId ? +v.parentescoId : undefined,
      porcentajeCobertura: this.esPrevisionMascotas() ? 100 : +(v.porcentajeCobertura ?? 100),
      caracteristicas:     this.esPrevisionMascotas() ? v.caracteristicas || undefined : undefined,
      fotoUrl:             this.esPrevisionMascotas() ? v.fotoUrl || undefined : undefined,
      peso:                this.esPrevisionMascotas() ? (v.peso ?? undefined) : undefined,
      raza:                this.esPrevisionMascotas() ? v.raza || undefined : undefined,
      edad:                this.esPrevisionMascotas() ? (v.edad ?? undefined) : undefined
    };
    const actualizar = (fotoUrl?: string) => {
      if (fotoUrl) req.fotoUrl = fotoUrl;
      return this.beneficiarioService.actualizar(this.contratoId!, this.beneficiarioEditandoId!, req);
    };

    const solicitud = this.esPrevisionMascotas() && this.fotoMascotaSeleccionada
      ? this.contratoService.subirFotoBeneficiarioMascota(this.contratoId, this.fotoMascotaSeleccionada).pipe(
          switchMap(({ url }) => {
            const fullUrl = this.urlMascota(url);
            if (fullUrl) this.fotoMascotaPreview.set(`${fullUrl}?v=${Date.now()}`);
            return actualizar(url);
          })
        )
      : actualizar();

    this.subiendoFotoMascota.set(!!this.fotoMascotaSeleccionada);
    solicitud.subscribe({
      next: (actualizado) => {
        this.beneficiarios.update(list => list.map(b => b.id === actualizado.id ? actualizado : b));
        this.fotoMascotaCacheKey.set(Date.now());
        this.guardandoEdicion.set(false);
        this.subiendoFotoMascota.set(false);
        this.cerrarEditar();
        this.successMsg.set('Beneficiario actualizado correctamente.');
        setTimeout(() => this.successMsg.set(''), 4000);
      },
      error: (err) => {
        this.guardandoEdicion.set(false);
        this.subiendoFotoMascota.set(false);
        const details = err?.error?.details as string[] | undefined;
        this.errorMsg.set(details?.join(', ') ?? err?.error?.message ?? err?.error?.mensaje ?? 'Error al actualizar.');
      }
    });
  }

  abrirConfEliminar(b: Beneficiario) {
    this.beneficiarioAEliminarId = b.id;
    this.beneficiarioAEliminarNombre.set(b.nombreCompleto);
    this.mostrarConfEliminar.set(true);
  }

  cerrarConfEliminar() {
    this.mostrarConfEliminar.set(false);
    this.beneficiarioAEliminarId = null;
    this.beneficiarioAEliminarNombre.set('');
  }

  confirmarEliminar() {
    if (!this.contratoId || !this.beneficiarioAEliminarId) return;
    this.eliminando.set(true);
    this.beneficiarioService.eliminar(this.contratoId, this.beneficiarioAEliminarId).subscribe({
      next: () => {
        const id = this.beneficiarioAEliminarId!;
        this.beneficiarios.update(list => list.filter(b => b.id !== id));
        this.eliminando.set(false);
        this.cerrarConfEliminar();
        this.successMsg.set('Beneficiario eliminado correctamente.');
        setTimeout(() => this.successMsg.set(''), 4000);
      },
      error: (err) => {
        this.eliminando.set(false);
        this.errorMsg.set(err?.error?.message ?? err?.error?.mensaje ?? 'Error al eliminar.');
        this.cerrarConfEliminar();
      }
    });
  }

  abrirModal() {
    if (this.limitAlcanzado()) {
      this.errorMsg.set(`El plan solo permite ${this.maxBeneficiarios()} beneficiario(s). Ha alcanzado el límite permitido.`);
      return;
    }
    this.form.reset({ porcentajeCobertura: 100 });
    this.errorMsg.set('');
    this.mostrarModal.set(true);
  }

  cerrarModal() {
    this.mostrarModal.set(false);
    this.form.reset();
  }

  isInvalid(field: string): boolean {
    const c = this.form.get(field);
    return !!(c?.invalid && (c?.touched || c?.dirty));
  }

  isInvalidEdit(field: string): boolean {
    const c = this.formEditar.get(field);
    return !!(c?.invalid && (c?.touched || c?.dirty));
  }

  guardar() {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    if (!this.contratoId) {
      this.errorMsg.set('No hay un contrato activo al que agregar beneficiarios.');
      return;
    }
    this.guardando.set(true);
    this.errorMsg.set('');
    const v = this.form.getRawValue();
    const req: BeneficiarioRequest = {
      nombre:              v.nombre!,
      apPaterno:           v.apPaterno!,
      apMaterno:           v.apMaterno        || undefined,
      fechaNacimiento:     v.fechaNacimiento  || undefined,
      telefono:            v.telefono         || undefined,
      correo:              v.correo           || undefined,
      parentescoId:        +v.parentescoId!,
      porcentajeCobertura: +(v.porcentajeCobertura ?? 100)
    };
    this.contratoService.agregarBeneficiario(this.contratoId, req).subscribe({
      next: (nuevo) => {
        this.beneficiarios.update(list => [...list, nuevo]);
        this.guardando.set(false);
        this.cerrarModal();
        this.successMsg.set('Beneficiario agregado correctamente.');
        setTimeout(() => this.successMsg.set(''), 4000);
      },
      error: (err) => {
        this.guardando.set(false);
        const details = err?.error?.details as string[] | undefined;
        const msg = details?.join(', ') ?? err?.error?.message ?? err?.error?.mensaje ?? 'Error al guardar el beneficiario.';
        this.errorMsg.set(msg);
      }
    });
  }

  parentescoLabel(parentesco: string | undefined): string {
    if (!parentesco) return '—';
    const found = this.parentescos().find(p => p.clave === parentesco);
    return found?.nombre ?? parentesco;
  }

  avatarColor(index: number): string {
    return this.AVATAR_COLORS[index % this.AVATAR_COLORS.length];
  }

  inicialesDeNombre(nombre: string): string {
    const partes = (nombre ?? '').trim().split(/\s+/);
    return partes.length >= 2
      ? (partes[0][0] + partes[1][0]).toUpperCase()
      : (partes[0]?.[0] ?? '?').toUpperCase();
  }


}

