import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { UsuarioSocio, PageResponse } from '../models/usuario.model';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class UsuarioService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/usuarios`;

  listar(q?: string, page = 0, size = 20) {
    let params = new HttpParams().set('page', page).set('size', size);
    if (q) params = params.set('q', q);
    return this.http.get<PageResponse<UsuarioSocio>>(this.base, { params });
  }

  darDeBaja(id: number) {
    return this.http.delete<void>(`${this.base}/${id}/baja`);
  }

  eliminar(id: number) {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  eliminarCliente(personaId: number) {
    return this.http.delete<void>(`${environment.apiUrl}/panel/clientes/${personaId}`);
  }

  darDeBajaAgente(usuarioId: number) {
    return this.http.delete<void>(`${environment.apiUrl}/panel/agentes/${usuarioId}`);
  }
}
