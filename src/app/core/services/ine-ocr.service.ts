import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { IneScanResponse } from '../models/ine-scan.model';

@Injectable({ providedIn: 'root' })
export class IneOcrService {
  private readonly http = inject(HttpClient);
  private readonly endpoint = `${environment.apiUrl}/ocr/personas`;

  escanearAnverso(image: File, personaId: number): Observable<IneScanResponse> {
    const form = new FormData();
    form.append('ineFrente', image, 'ine-frente.jpg');
    return this.http.post<IneScanResponse>(`${this.endpoint}/${personaId}/ine/scan`, form);
  }
}