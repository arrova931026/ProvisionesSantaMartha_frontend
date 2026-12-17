import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { forkJoin, of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { ContratoService } from '../../core/services/contrato.service';
import { CobroService } from '../../core/services/cobro.service';
import { ContratoResponse, etiquetaFrecuenciaPago, esContratoMutualistaMascotas } from '../../core/models/contrato.model';
import { MascotaContratoComponent } from '../../shared/mascota-contrato/mascota-contrato';
import { BeneficiarioResponse } from '../../core/models/beneficiario.model';
import { CobroProgramado } from '../../core/models/cobro.model';
import { ContratoSeleccionService } from '../../core/services/contrato-seleccion.service';

@Component({
  selector: 'app-plan-funerario',
  imports: [CurrencyPipe, DatePipe, RouterLink, FormsModule, MascotaContratoComponent],
  templateUrl: './plan-funerario.html'
})
export class PlanFunerarioComponent implements OnInit, OnDestroy {
  readonly etiquetaFrecuenciaPago = etiquetaFrecuenciaPago;
  readonly esMascotas = computed(() => esContratoMutualistaMascotas(this.contrato()));
  private readonly auth = inject(AuthService);
  private readonly contratoService = inject(ContratoService);
  private readonly contratoSeleccion = inject(ContratoSeleccionService);
  private readonly cobroService = inject(CobroService);

  readonly contrato = signal<ContratoResponse | null>(null);
  /** Todos los contratos del cliente (para el selector multi-contrato). */
  readonly contratos = signal<ContratoResponse[]>([]);
  readonly beneficiarios = signal<BeneficiarioResponse[]>([]);
  readonly cobros = signal<CobroProgramado[]>([]);
  readonly loading = signal(true);
  readonly errorMsg = signal('');
  readonly descargandoPdf = signal(false);
  readonly mostrarServicios = signal(false);
  private errorTimeoutId: ReturnType<typeof setTimeout> | undefined;

  readonly vigenciaPct = computed(() => {
    const c = this.contrato();
    if (!c?.fechaInicio || !c?.fechaVencimiento) return 0;
    const inicio = new Date(c.fechaInicio).getTime();
    const fin    = new Date(c.fechaVencimiento).getTime();
    const total  = fin - inicio;
    if (total <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round(((Date.now() - inicio) / total) * 100)));
  });

  readonly aniosTranscurridos = computed(() => {
    const fi = this.contrato()?.fechaInicio;
    if (!fi) return 0;
    return Math.floor((Date.now() - new Date(fi).getTime()) / (365.25 * 24 * 3600 * 1000));
  });

  readonly aniosRestantes = computed(() => {
    const fv = this.contrato()?.fechaVencimiento;
    if (!fv) return null;
    return Math.max(0, Math.floor((new Date(fv).getTime() - Date.now()) / (365.25 * 24 * 3600 * 1000)));
  });

  readonly mensualidadesPagadas = computed(() =>
    this.cobros().filter(c => c.estadoCobro === 'PAGADO').length
  );

  /** Vencidos (todos) + 1 si hay un próximo pendiente — misma lógica que cobros */
  readonly cantidadPendientes = computed(() => {
    const vencidos = this.cobros().filter(c => c.estadoCobro === 'VENCIDO').length;
    const tieneProximo = this.cobros().some(c => c.estadoCobro === 'PENDIENTE');
    return vencidos + (tieneProximo ? 1 : 0);
  });

  readonly cobrosPendientes = computed(() =>
    this.cobros().filter(c => c.estadoCobro === 'PENDIENTE' || c.estadoCobro === 'VENCIDO')
  );

  /** Igual que mensualidadesVisibles en cobros: vencidos/pendientes primero, pagados al final */
  readonly cobrosRecientes = computed(() => {
    const pendientes = this.cobros()
      .filter(c => c.estadoCobro !== 'PAGADO')
      .sort((a, b) => a.numeroMensualidad - b.numeroMensualidad);
    const pagados = this.cobros()
      .filter(c => c.estadoCobro === 'PAGADO')
      .sort((a, b) => b.numeroMensualidad - a.numeroMensualidad);
    return [...pendientes, ...pagados].slice(0, 5);
  });

  readonly duracionTotal = computed(() => {
    const c = this.contrato();
    if (!c?.fechaInicio || !c?.fechaVencimiento) return null;
    const inicio = new Date(c.fechaInicio);
    const fin    = new Date(c.fechaVencimiento);
    let anios = fin.getFullYear() - inicio.getFullYear();
    let meses = fin.getMonth() - inicio.getMonth();
    if (meses < 0) { anios--; meses += 12; }
    const partes: string[] = [];
    if (anios > 0) partes.push(`${anios} año${anios !== 1 ? 's' : ''}`);
    if (meses > 0) partes.push(`${meses} mes${meses !== 1 ? 'es' : ''}`);
    return partes.length > 0 ? partes.join(' y ') : '—';
  });

  readonly beneficiariosDisponibles = computed(() => {
    const max = this.contrato()?.planNumeroBeneficiarios ?? 0;
    if (max === 0) return null;
    return max - this.beneficiarios().length;
  });

  ngOnInit() {
    const user = this.auth.currentUser();
    if (!user?.personaId) { this.loading.set(false); return; }

    this.contratoService.listarPorPersona(user.personaId).pipe(
      catchError(() => of<ContratoResponse[]>([])),
      switchMap((contratos: ContratoResponse[]) => {
        this.contratos.set(contratos);
        const activo = this.contratoSeleccion.obtener(user.personaId, contratos);
        this.contrato.set(activo);
        if (!activo) return of({ benefs: [] as BeneficiarioResponse[], cobros: [] as CobroProgramado[] });
        return forkJoin({
          benefs: esContratoMutualistaMascotas(activo) ? of([]) : this.contratoService.listarBeneficiarios(activo.id).pipe(catchError(() => of<BeneficiarioResponse[]>([]))),
          cobros: this.cobroService.listarPorContrato(activo.id).pipe(catchError(() => of<CobroProgramado[]>([])))
        });
      })
    ).subscribe({
      next: ({ benefs, cobros }) => {
        this.beneficiarios.set(benefs);
        this.cobros.set(cobros);
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Cambia el contrato mostrado y recarga beneficiarios + cobros. */
  seleccionarContrato(contratoId: number) {
    const sel = this.contratos().find(c => c.id === contratoId);
    if (!sel) return;
    this.contratoSeleccion.guardar(this.auth.currentUser()?.personaId ?? 0, sel.id);
    this.contrato.set(sel);
    forkJoin({
      benefs: esContratoMutualistaMascotas(sel) ? of([]) : this.contratoService.listarBeneficiarios(sel.id).pipe(catchError(() => of<BeneficiarioResponse[]>([]))),
      cobros: this.cobroService.listarPorContrato(sel.id).pipe(catchError(() => of<CobroProgramado[]>([])))
    }).subscribe(({ benefs, cobros }) => {
      this.beneficiarios.set(benefs);
      this.cobros.set(cobros);
    });
  }

  descargarPdf() {
    const c = this.contrato();
    if (!c) return;
    this.clearErrorTimeout();
    this.errorMsg.set('');
    this.descargandoPdf.set(true);
    this.contratoService.descargarPdf(c.id).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Contrato_${c.numeroContrato}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
        this.descargandoPdf.set(false);
      },
      error: () => {
        this.errorMsg.set('No se pudo descargar el contrato. Intente de nuevo.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        this.errorTimeoutId = setTimeout(() => this.errorMsg.set(''), 7000);
        this.descargandoPdf.set(false);
      }
    });
  }

  ngOnDestroy(): void {
    this.clearErrorTimeout();
  }

  cerrarErrorDescarga(): void {
    this.clearErrorTimeout();
    this.errorMsg.set('');
  }

  private clearErrorTimeout(): void {
    if (this.errorTimeoutId !== undefined) clearTimeout(this.errorTimeoutId);
  }

  contratoEstadoBadge(): string {
    const estado = this.contrato()?.estadoClave;
    if (estado === 'VIGENTE' || estado === 'ACTIVO') return 'badge-estado badge-activo';
    if (estado === 'PENDIENTE') return 'badge-estado badge-pendiente';
    return 'badge-estado badge-vencido';
  }

  estadoBadgeClass(): string {
    const estado = this.contrato()?.estadoClave;
    const map: Record<string, string> = {
      'VIGENTE':    'badge-verde',
      'PENDIENTE':  'badge-amarillo',
      'SINIESTRADO':'badge-azul',
      'VENCIDO':    'badge-rojo',
      'CANCELADO':  'badge-rojo',
      'SUSPENDIDO': 'badge-amarillo'
    };
    return estado ? (map[estado] ?? 'badge-azul') : 'badge-azul';
  }

  cobroBadgeClass(cobro: CobroProgramado): string {
    const map: Record<string, string> = {
      'PAGADO':     'mes-badge mes-pagado',
      'PENDIENTE':  'mes-badge mes-pendiente',
      'VENCIDO':    'mes-badge mes-vencido',
      'CANCELADO':  'mes-badge mes-vencido',
      'PROGRAMADA': 'mes-badge mes-programada'
    };
    return map[this.estadoVisualCobro(cobro)] ?? 'mes-badge';
  }

  cobrosIcono(estado: string): string {
    const map: Record<string, string> = {
      'PAGADO':     'bi-check',
      'PENDIENTE':  'bi-clock',
      'VENCIDO':    'bi-exclamation-circle-fill',
      'CANCELADO':  'bi-x-circle',
      'PROGRAMADA': 'bi-calendar2'
    };
    return map[estado] ?? 'bi-circle';
  }

  /** ID del primer cobro PENDIENTE (próximo a vencer) */
  private get _proximoPendienteId(): number | null {
    const primero = this.cobros()
      .filter(c => c.estadoCobro === 'PENDIENTE')
      .sort((a, b) => a.numeroMensualidad - b.numeroMensualidad)[0];
    return primero?.id ?? null;
  }

  /** PENDIENTE próximo → 'PENDIENTE'; posteriores → 'PROGRAMADA'; demás sin cambio */
  estadoVisualCobro(cobro: CobroProgramado): string {
    if (cobro.estadoCobro !== 'PENDIENTE') return cobro.estadoCobro;
    return cobro.id === this._proximoPendienteId ? 'PENDIENTE' : 'PROGRAMADA';
  }

  inicialesDeNombre(nombre: string): string {
    const partes = (nombre ?? '').trim().split(/\s+/);
    return partes.length >= 2
      ? (partes[0][0] + partes[1][0]).toUpperCase()
      : (partes[0]?.[0] ?? '?').toUpperCase();
  }
}

