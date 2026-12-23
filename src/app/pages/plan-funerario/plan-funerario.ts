import { Component, inject, signal, computed, OnInit, OnDestroy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { of } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { AuthService } from '../../core/services/auth.service';
import { ContratoService } from '../../core/services/contrato.service';
import { CobroService } from '../../core/services/cobro.service';
import { ContratoResponse, etiquetaFrecuenciaPago, esContratoMutualistaMascotas } from '../../core/models/contrato.model';
import { CobroProgramado } from '../../core/models/cobro.model';
import { ContratoSeleccionService } from '../../core/services/contrato-seleccion.service';

@Component({
  selector: 'app-plan-funerario',
  imports: [CurrencyPipe, DatePipe, RouterLink, FormsModule],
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

  ngOnInit() {
    const user = this.auth.currentUser();
    if (!user?.personaId) { this.loading.set(false); return; }

    this.contratoService.listarPorPersona(user.personaId).pipe(
      catchError(() => of<ContratoResponse[]>([])),
      switchMap((contratos: ContratoResponse[]) => {
        this.contratos.set(contratos);
        const activo = this.contratoSeleccion.obtener(user.personaId, contratos);
        this.contrato.set(activo);
        if (!activo) return of([] as CobroProgramado[]);
        return this.cobroService.listarPorContrato(activo.id).pipe(catchError(() => of<CobroProgramado[]>([])));
      })
    ).subscribe({
      next: cobros => {
        this.cobros.set(cobros);
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Cambia el contrato mostrado y recarga sus cobros. */
  seleccionarContrato(contratoId: number) {
    const sel = this.contratos().find(c => c.id === contratoId);
    if (!sel) return;
    this.contratoSeleccion.guardar(this.auth.currentUser()?.personaId ?? 0, sel.id);
    this.contrato.set(sel);
    this.cobroService.listarPorContrato(sel.id)
      .pipe(catchError(() => of<CobroProgramado[]>([])))
      .subscribe(cobros => this.cobros.set(cobros));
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

}

