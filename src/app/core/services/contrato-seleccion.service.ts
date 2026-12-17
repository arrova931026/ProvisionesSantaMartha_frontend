import { Injectable } from '@angular/core';
import { ContratoResponse } from '../models/contrato.model';

@Injectable({ providedIn: 'root' })
export class ContratoSeleccionService {
  private readonly prefijo = 'shsm.contratoSeleccionado.';

  obtener(personaId: number, contratos: ContratoResponse[]): ContratoResponse | null {
    if (!contratos.length) return null;

    const guardado = this.leer(personaId);
    if (guardado != null) {
      const coincide = contratos.find(c => c.id === guardado);
      if (coincide) return coincide;
    }

    return contratos.find(c => c.estadoClave === 'VIGENTE' || c.activo) ?? contratos[0];
  }

  guardar(personaId: number, contratoId: number): void {
    localStorage.setItem(`${this.prefijo}${personaId}`, String(contratoId));
  }

  private leer(personaId: number): number | null {
    const valor = localStorage.getItem(`${this.prefijo}${personaId}`);
    if (!valor) return null;
    const id = Number(valor);
    return Number.isInteger(id) ? id : null;
  }
}
