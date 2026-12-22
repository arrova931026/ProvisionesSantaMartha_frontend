import { Injectable } from '@angular/core';
import { IneFrameAnalysis, IneScannerPoint } from '../models/ine-scan.model';

type ScanTask = 'analyze' | 'rectify' | 'rotate';
interface ScanRequest {
  id: number;
  task: ScanTask;
  buffer: ArrayBuffer;
  corners?: IneScannerPoint[];
  rotation?: number;
}
interface ScanResponse {
  id: number;
  analysis?: IneFrameAnalysis;
  image?: ArrayBuffer;
  error?: string;
}
interface PendingRequest {
  resolve: (value: ScanResponse) => void;
  reject: (reason: Error) => void;
}

@Injectable({ providedIn: 'root' })
export class IneImageScannerService {
  private worker: Worker | null = null;
  private requestId = 0;
  private readonly pending = new Map<number, PendingRequest>();

  async analizar(image: File): Promise<IneFrameAnalysis> {
    const response = await this.send('analyze', image);
    if (!response.analysis) throw new Error('No se pudo analizar la imagen.');
    return response.analysis;
  }

  async rectificar(image: File, corners: IneScannerPoint[]): Promise<File> {
    const response = await this.send('rectify', image, corners);
    if (!response.image) throw new Error('No se pudo corregir la perspectiva de la imagen.');
    return new File([response.image], 'ine-frente.jpg', { type: 'image/jpeg' });
  }

  async rotar(image: File, degrees: number): Promise<File> {
    const response = await this.send('rotate', image, undefined, degrees);
    if (!response.image) throw new Error('No se pudo rotar la imagen.');
    return new File([response.image], 'ine-frente.jpg', { type: 'image/jpeg' });
  }

  liberar(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const request of this.pending.values()) request.reject(new Error('Escaneo cancelado.'));
    this.pending.clear();
  }

  private async send(task: ScanTask, image: File, corners?: IneScannerPoint[], rotation?: number): Promise<ScanResponse> {
    const worker = this.getWorker();
    const buffer = await image.arrayBuffer();
    const id = ++this.requestId;
    const result = new Promise<ScanResponse>((resolve, reject) => this.pending.set(id, { resolve, reject }));
    const request: ScanRequest = { id, task, buffer, corners, rotation };
    worker.postMessage(request, [buffer]);
    return result;
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') throw new Error('Este navegador no permite procesar imágenes en segundo plano.');
    const worker = new Worker(new URL('./ine-image.worker', import.meta.url));
    worker.onmessage = ({ data }: MessageEvent<ScanResponse>) => {
      const request = this.pending.get(data.id);
      if (!request) return;
      this.pending.delete(data.id);
      if (data.error) request.reject(new Error(data.error));
      else request.resolve(data);
    };
    worker.onerror = () => {
      for (const request of this.pending.values()) request.reject(new Error('Falló el procesamiento de la imagen.'));
      this.pending.clear();
      worker.terminate();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }
}