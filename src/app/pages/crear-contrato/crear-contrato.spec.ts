import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { CrearContratoComponent } from './crear-contrato';
import { AuthService } from '../../core/services/auth.service';
import { PersonaService } from '../../core/services/persona.service';
import { DocumentoService } from '../../core/services/documento.service';
import { ContratoService } from '../../core/services/contrato.service';
import { PersonaResponse } from '../../core/models/persona.model';
import { MUTUALISTA_MASCOTAS_DEFAULTS } from '../../core/models/tarifa.model';
import { IneImageScannerService } from '../../core/services/ine-image-scanner.service';

describe('Contrato mutualista de mascotas', () => {
  let component: CrearContratoComponent;
  const crear = vi.fn();
  const agregarBeneficiario = vi.fn();
  const subirDocumento = vi.fn();
  const subirIne = vi.fn();
  const actualizarPersona = vi.fn();
  const liberarScanner = vi.fn();
  const rectificarImagen = vi.fn();
  const mascota = { nombre: 'Luna', especie: 'Perro', raza: 'Mestiza', peso: 12.5, colorCaracteristicas: 'Blanca con manchas' };

  beforeEach(() => {
    vi.useFakeTimers();
    crear.mockReset().mockReturnValue(of({ id: 8, numeroContrato: 'PRUEBA' }));
    agregarBeneficiario.mockReset();
    subirDocumento.mockReset().mockReturnValue(of({ clave: 'INE' }));
    subirIne.mockReset().mockReturnValue(of({ clave: 'INE' }));
    actualizarPersona.mockReset();
    liberarScanner.mockReset();
    rectificarImagen.mockReset();
    TestBed.configureTestingModule({ providers: [
      FormBuilder,
      { provide: AuthService, useValue: {} },
      { provide: PersonaService, useValue: { actualizar: actualizarPersona } },
      { provide: DocumentoService, useValue: { subirDocumento, subirIne } },
      { provide: IneImageScannerService, useValue: { liberar: liberarScanner, rectificar: rectificarImagen } },
      { provide: HttpClient, useValue: {} },
      { provide: Router, useValue: { navigate: vi.fn() } },
      { provide: ActivatedRoute, useValue: {} },
      { provide: ContratoService, useValue: { crear, agregarBeneficiario, enviarPdf: () => of({}) } }
    ] });
    component = TestBed.runInInjectionContext(() => new CrearContratoComponent());
    component.persona.set({ id: 1, fechaNacimiento: '1940-01-01' } as PersonaResponse);
    component.seleccionarPlan({ id: 4, nombre: 'Mascotas anual', tipoPlan: 'MUTUALISTA_MASCOTAS', articulosIncluidos: [], ...MUTUALISTA_MASCOTAS_DEFAULTS });
  });

  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('ordena la categoria antes de prevision de mascotas', () => {
    expect(component.tiposPlan.map(tipo => tipo.clave)).toEqual(['MUTUALISTA', 'HUMANOS', 'MUTUALISTA_MASCOTAS', 'MASCOTAS']);
  });

  it('permite seleccionar cada categoría de plan explícitamente', () => {
    for (const tipo of component.tiposPlan) {
      component.seleccionarTipoPlan(tipo.clave);
      expect(component.tipoPlanActivo()).toBe(tipo.clave);
      expect(component.tipoPlanMovilSeleccionado()).toBe(tipo.clave);
    }
  });

  it('no muestra una categoría móvil seleccionada por defecto', () => {
    const componentNuevo = TestBed.runInInjectionContext(() => new CrearContratoComponent());

    expect(componentNuevo.tipoPlanMovilSeleccionado()).toBeNull();
    expect(componentNuevo.tipoPlanActivo()).toBeNull();
    expect(componentNuevo.planesVisibles()).toEqual([]);
  });

  it('restablece el scroll vertical al inicio al entrar y volver al paso de planes', () => {
    component.loading.set(false);
    component.videoSubido.set(true);
    document.documentElement.scrollTop = 240;
    document.body.scrollTop = 240;

    component.irPaso3();

    expect(component.paso()).toBe(3);
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);

    component.paso.set(4);
    document.documentElement.scrollTop = 180;
    document.body.scrollTop = 180;
    component.volverAPaso(3);

    expect(component.paso()).toBe(3);
    expect(document.documentElement.scrollTop).toBe(0);
    expect(document.body.scrollTop).toBe(0);
  });

  it('desplaza la página hasta el plan elegido', () => {
    const plan = component.planSeleccionado()!;
    const scrollIntoView = vi.fn();
    const event = { currentTarget: { scrollIntoView } } as unknown as Event;

    component.seleccionarPlan(plan, event);

    expect(component.planSeleccionado()).toBe(plan);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start', inline: 'nearest' });
  });

  it('desplaza a los datos de la mascota sin avanzar el paso', () => {
    const titulo = document.createElement('h3');
    titulo.id = 'datosMascotaTitulo';
    titulo.scrollIntoView = vi.fn();
    document.body.appendChild(titulo);
    component.paso.set(3);

    component.enfocarDatosMascota();

    expect(titulo.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start', inline: 'nearest' });
    expect(component.paso()).toBe(3);
    titulo.remove();
  });

  it('desplaza a los servicios incluidos al elegir una forma de aportación', () => {
    const cobertura = document.createElement('section');
    cobertura.id = 'mutualista-coverage';
    cobertura.scrollIntoView = vi.fn();
    document.body.appendChild(cobertura);
    component.paso.set(3);
    component.tipoPlanActivo.set('MUTUALISTA');
    component.planes.set([{
      id: 1, nombre: 'Mutualista', tipoPlan: 'MUTUALISTA', precioTotal: 365,
      mensualidad: 30.42, duracionMeses: 12, numeroBeneficiarios: 1, articulosIncluidos: []
    }]);

    component.seleccionarFrecuenciaPago('MENSUAL');
    vi.runOnlyPendingTimers();

    expect(component.frecuenciaPago()).toBe('MENSUAL');
    expect(cobertura.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start', inline: 'nearest' });
    cobertura.remove();
  });

  it.each(['HUMANOS', 'MASCOTAS'] as const)('agrega beneficiarios de %s solo cuando se solicitan', tipoPlan => {
    component.docs.set([{ clave: 'INE', etiqueta: 'INE', subido: true }]);
    component.seleccionarPlan({
      id: 1, nombre: 'Plan de prueba', tipoPlan, precioTotal: 1000,
      mensualidad: 100, duracionMeses: 10, numeroBeneficiarios: 2, articulosIncluidos: []
    });

    component.irPaso4();
    expect(component.paso()).toBe(4);
    expect(component.benefArray.length).toBe(0);

    component.agregarBeneficiarioForm();
    component.benefArray.at(0).get('nombre')?.setValue('Ejemplo');
    component.paso.set(3);
    component.irPaso4();
    expect(component.benefArray.length).toBe(1);
    expect(component.benefArray.at(0).get('nombre')?.value).toBe('Ejemplo');

    component.agregarBeneficiarioForm();
    component.agregarBeneficiarioForm();
    expect(component.benefArray.length).toBe(2);
  });

  it('crea beneficiarios humanos sin pedir ni enviar contacto o cobertura capturada', () => {
    component.seleccionarPlan({
      id: 2, nombre: 'Plan humano', tipoPlan: 'HUMANOS', precioTotal: 1000,
      mensualidad: 100, duracionMeses: 10, numeroBeneficiarios: 1, articulosIncluidos: []
    });
    component.persona.set({ id: 1, fechaNacimiento: '1990-01-01' } as PersonaResponse);
    component.parentescos.set([{ id: 3, clave: 'PADRE', nombre: 'Padre' }]);
    agregarBeneficiario.mockReturnValue(of({}));

    component.agregarBeneficiarioForm();
    component.benefArray.at(0).patchValue({
      nombre: 'Ana', apPaterno: 'López', apMaterno: 'Pérez',
      fechaNacimiento: '1992-02-03', parentescoId: 3
    });
    component.terminarContrato();

    expect(component.benefArray.at(0).get('telefono')).toBeNull();
    expect(component.benefArray.at(0).get('correo')).toBeNull();
    expect(component.benefArray.at(0).get('porcentajeCobertura')).toBeNull();
    expect(agregarBeneficiario).toHaveBeenCalledWith(8, {
      nombre: 'Ana', apPaterno: 'López', apMaterno: 'Pérez',
      fechaNacimiento: '1992-02-03', parentescoId: 3, porcentajeCobertura: 100
    });
  });

  it('bloquea continuar mientras la INE no esté cargada', () => {
    component.docs.set([{ clave: 'INE', etiqueta: 'Credencial INE / IFE', subido: false }]);

    component.irPaso2();

    expect(component.paso()).toBe(1);
    expect(component.puedeContinuarDocumentos()).toBe(false);
  });

  it('permite regresar directamente a los pasos anteriores sin saltar hacia adelante', () => {
    component.loading.set(false);
    component.paso.set(4);
    expect(component.puedeVolverAPaso(1)).toBe(true);
    expect(component.puedeVolverAPaso(2)).toBe(true);
    expect(component.puedeVolverAPaso(3)).toBe(true);
    expect(component.puedeVolverAPaso(4)).toBe(false);

    component.volverAPaso(1);
    expect(component.paso()).toBe(1);
    component.volverAPaso(3);
    expect(component.paso()).toBe(1);
  });

  it('conserva el video enviado al regresar al consentimiento', () => {
    component.loading.set(false);
    component.paso.set(4);
    component.videoEstado.set('detenido');
    component.videoSubido.set(true);
    const iniciarCamara = vi.spyOn(component, '_iniciarCamaraVideo');

    component.volverAPaso(2);

    expect(component.paso()).toBe(2);
    expect(component.videoSubido()).toBe(true);
    expect(iniciarCamara).not.toHaveBeenCalled();
  });

  it('detiene la cámara al regresar desde consentimiento', () => {
    component.loading.set(false);
    component.paso.set(2);
    const detenerCamara = vi.spyOn(component, '_detenerCamaraVideo');

    component.volverAPaso(1);

    expect(component.paso()).toBe(1);
    expect(detenerCamara).toHaveBeenCalledOnce();
  });

  it('conserva el video enviado al avanzar de nuevo desde documentos', () => {
    component.docs.set([{ clave: 'INE', etiqueta: 'INE', subido: true }]);
    component.videoEstado.set('detenido');
    component.videoSubido.set(true);
    const iniciarCamara = vi.spyOn(component, '_iniciarCamaraVideo');

    component.irPaso2();

    expect(component.paso()).toBe(2);
    expect(component.videoSubido()).toBe(true);
    expect(iniciarCamara).not.toHaveBeenCalled();
  });

  it('libera la cámara si se concede después de salir del consentimiento', async () => {
    let resolverCamara!: (stream: MediaStream) => void;
    const detener = vi.fn();
    const stream = { getTracks: () => [{ stop: detener }] } as unknown as MediaStream;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise<MediaStream>(resolve => { resolverCamara = resolve; }) } });
    component.loading.set(false);
    component.paso.set(2);

    const inicio = component._iniciarCamaraVideo();
    component.volverAPaso(1);
    resolverCamara(stream);
    await inicio;

    expect(detener).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('solicita cámara y micrófono y permite reintentar tras denegar permisos', async () => {
    const detener = vi.fn();
    const stream = { getTracks: () => [{ stop: detener }] } as unknown as MediaStream;
    const solicitar = vi.fn()
      .mockRejectedValueOnce(new DOMException('Permiso denegado', 'NotAllowedError'))
      .mockResolvedValueOnce(stream);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: solicitar } });
    component.paso.set(2);

    await component._iniciarCamaraVideo();

    expect(solicitar).toHaveBeenCalledWith(expect.objectContaining({ audio: true, video: expect.any(Object) }));
    expect(component.permisoVideoRequerido()).toBe(true);
    expect(component.solicitandoVideo()).toBe(false);

    await component._iniciarCamaraVideo();

    expect(component.permisoVideoRequerido()).toBe(false);
    expect(component.errorVideo()).toBe('');
    component._detenerCamaraVideo();
    expect(detener).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('desplaza al encabezado de consentimiento en móvil', () => {
    Object.defineProperty(component, 'isMobile', { value: true });
    component.docs.set([{ clave: 'INE', etiqueta: 'INE', subido: true }]);
    component.videoEstado.set('detenido');
    component.videoSubido.set(true);
    const titulo = document.createElement('h2');
    titulo.id = 'videoConsentimientoTitulo';
    titulo.scrollIntoView = vi.fn();
    document.body.appendChild(titulo);

    component.irPaso2();
    vi.advanceTimersByTime(80);

    expect(titulo.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    titulo.remove();
  });

  it('abre el modal de INE sin abrir el selector de archivos', () => {
    const selector = vi.spyOn(component, 'abrirSelectorIne');

    component.abrirModalDoc('INE', 'Credencial INE / IFE');

    expect(component.modalDocAbierto()).toBe(true);
    expect(component.modoModalDoc()).toBe('opciones');
    expect(selector).not.toHaveBeenCalled();
  });

  it.each([
    ['superior', 0, 20, [{ x: .1, y: .3 }, { x: .9, y: .3 }, { x: .9, y: .9 }, { x: .1, y: .9 }]],
    ['inferior', 0, -20, [{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .7 }, { x: .1, y: .7 }]],
    ['izquierdo', 20, 0, [{ x: .3, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .3, y: .9 }]],
    ['derecho', -20, 0, [{ x: .1, y: .1 }, { x: .7, y: .1 }, { x: .7, y: .9 }, { x: .1, y: .9 }]]
  ] as const)('ajusta el borde %s manteniendo el rectángulo', (borde, deltaX, deltaY, esperadas) => {
    component.ineCorners.set([{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .1, y: .9 }]);
    const target = {
      closest: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }),
      setPointerCapture: vi.fn()
    };
    const evento = (type: string, clientX: number, clientY: number) => ({
      type, clientX, clientY, pointerId: 1, currentTarget: target, preventDefault: vi.fn()
    }) as unknown as PointerEvent;

    component.moverLineaIne(borde, evento('pointerdown', 50, 50));
    component.moverLineaIne(borde, evento('pointermove', 50 + deltaX, 50 + deltaY));

    component.ineCorners().forEach((corner, index) => {
      expect(corner.x).toBeCloseTo(esperadas[index].x);
      expect(corner.y).toBeCloseTo(esperadas[index].y);
    });
  });

  it('evita que las líneas se crucen y permite ajustarlas con el teclado', () => {
    component.ineCorners.set([{ x: .1, y: .1 }, { x: .9, y: .1 }, { x: .9, y: .9 }, { x: .1, y: .9 }]);
    const target = {
      closest: () => ({ getBoundingClientRect: () => ({ width: 100, height: 100 }) }),
      setPointerCapture: vi.fn()
    };
    const evento = (type: string, clientX: number) => ({
      type, clientX, clientY: 50, pointerId: 1, currentTarget: target, preventDefault: vi.fn()
    }) as unknown as PointerEvent;
    component.moverLineaIne('izquierdo', evento('pointerdown', 10));
    component.moverLineaIne('izquierdo', evento('pointermove', 150));
    expect(component.ineCorners()[0].x).toBeCloseTo(.88);
    expect(component.ineCorners()[3].x).toBeCloseTo(.88);
    component.moverLineaIne('izquierdo', evento('pointerup', 150));
    component.moverLineaIne('izquierdo', evento('pointermove', 10));
    expect(component.ineCorners()[0].x).toBeCloseTo(.88);

    const teclado = { key: 'ArrowLeft', preventDefault: vi.fn() } as unknown as KeyboardEvent;
    component.ajustarLineaIneConTeclado('izquierdo', teclado);
    expect(component.ineCorners()[0].x).toBeCloseTo(.87);
    expect(teclado.preventDefault).toHaveBeenCalledOnce();
  });

  it('espera la selección manual del reverso después de recortar el anverso', async () => {
    const anverso = new File(['front'], 'ine-anverso.jpg', { type: 'image/jpeg' });
    const selector = vi.spyOn(component, 'abrirSelectorIne');
    rectificarImagen.mockResolvedValue(anverso);
    component.modalDocClave.set('INE');
    component.ineCorners.set([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    (component as any).ineSourceFile = anverso;

    component.aplicarEdicionDoc();
    expect(component.ineTransition()).toBe('recuperando');
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2500);
    expect(component.ineTransition()).toBe('listo');
    expect(component.ineLado()).toBe('frente');
    await vi.advanceTimersByTimeAsync(1500);

    expect(component.ineLado()).toBe('reverso');
    expect(component.modoModalDoc()).toBe('opciones');
    expect((component as any).ineAnversoFile).toBe(anverso);
    expect(selector).not.toHaveBeenCalled();
  });

  it('muestra la transición del reverso antes de subir ambas caras', async () => {
    const anverso = new File(['front'], 'front.jpg', { type: 'image/jpeg' });
    const reverso = new File(['back'], 'back.jpg', { type: 'image/jpeg' });
    const respuesta = new Subject<any>();
    subirIne.mockReturnValue(respuesta);
    rectificarImagen.mockResolvedValue(reverso);
    component.modalDocClave.set('INE');
    component.modalDocAbierto.set(true);
    component.ineLado.set('reverso');
    component.ineCorners.set([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    (component as any).ineAnversoFile = anverso;
    (component as any).ineSourceFile = reverso;

    component.aplicarEdicionDoc();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2500);
    expect(component.ineTransition()).toBe('listo');
    expect(subirIne).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(subirIne).toHaveBeenCalledWith(1, anverso, reverso);
    expect(component.ineTransition()).toBe('listo');
    expect(component.cerrandoModalDoc()).toBe(false);
    respuesta.next({ clave: 'INE' });
    expect(component.cerrandoModalDoc()).toBe(true);
    expect(component.modalDocAbierto()).toBe(true);
    await vi.advanceTimersByTimeAsync(320);
    expect(component.modalDocAbierto()).toBe(false);
  });

  it('cancela la transición sin subir la INE', async () => {
    const reverso = new File(['back'], 'back.jpg', { type: 'image/jpeg' });
    rectificarImagen.mockResolvedValue(reverso);
    component.modalDocClave.set('INE');
    component.ineLado.set('reverso');
    component.ineCorners.set([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    (component as any).ineSourceFile = reverso;

    component.aplicarEdicionDoc();
    await Promise.resolve();
    component.cancelarCargaIne();
    await vi.advanceTimersByTimeAsync(5000);

    expect(component.ineTransition()).toBeNull();
    expect(subirIne).not.toHaveBeenCalled();
  });

  it('muestra el error de recorte sin confirmar la imagen', async () => {
    rectificarImagen.mockRejectedValue(new Error('Error al recortar'));
    component.modalDocClave.set('INE');
    component.ineCorners.set([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    (component as any).ineSourceFile = new File(['front'], 'front.jpg', { type: 'image/jpeg' });

    component.aplicarEdicionDoc();
    await Promise.resolve();
    await Promise.resolve();

    expect(component.modoModalDoc()).toBe('editar');
    expect(component.ineTransition()).toBeNull();
    expect(component.errorDoc()).toBe('Error al recortar');
  });

  it('ignora el resultado del recorte cuando se cancela antes de terminar', async () => {
    let terminarRecorte!: (file: File) => void;
    rectificarImagen.mockReturnValue(new Promise<File>(resolve => { terminarRecorte = resolve; }));
    const imagen = new File(['front'], 'front.jpg', { type: 'image/jpeg' });
    component.modalDocClave.set('INE');
    component.ineCorners.set([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    (component as any).ineSourceFile = imagen;

    component.aplicarEdicionDoc();
    component.cancelarCargaIne();
    terminarRecorte(imagen);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(5000);

    expect(component.ineTransition()).toBeNull();
    expect(component.ineLado()).toBe('frente');
    expect(subirIne).not.toHaveBeenCalled();
  });

  it('cancela la captura de INE y vuelve al paso 1', () => {
    component.paso.set(3);
    component.modalDocAbierto.set(true);
    component.modalDocClave.set('INE');
    (component as any).ineAnversoFile = new File(['front'], 'ine-anverso.jpg', { type: 'image/jpeg' });

    component.cancelarCargaIne();

    expect(component.paso()).toBe(1);
    expect(component.modalDocAbierto()).toBe(false);
    expect((component as any).ineAnversoFile).toBeNull();
    expect((component as any).ineReversoFile).toBeNull();
  });

  it('permite examinar otro reverso sin perder el anverso', () => {
    const anverso = new File(['front'], 'ine-anverso.jpg', { type: 'image/jpeg' });
    (component as any).ineAnversoFile = anverso;
    (component as any).ineReversoFile = new File(['back'], 'ine-reverso.jpg', { type: 'image/jpeg' });
    component.ineLado.set('reverso');

    component.volverAExaminarIne();

    expect((component as any).ineAnversoFile).toBe(anverso);
    expect((component as any).ineReversoFile).toBeNull();
    expect(component.ineLado()).toBe('reverso');
  });

  it('sube anverso y reverso juntos y habilita continuar', async () => {
    const anverso = new File(['front'], 'ine-anverso.jpg', { type: 'image/jpeg' });
    const reverso = new File(['back'], 'ine-reverso.jpg', { type: 'image/jpeg' });
    (component as any).ineAnversoFile = anverso;
    (component as any).ineReversoFile = reverso;
    component.modalDocAbierto.set(true);

    await (component as any).subirIneCompleta();

    expect(subirIne).toHaveBeenCalledWith(1, anverso, reverso);
    expect(component.docs()[0].subido).toBe(true);
    expect(component.puedeContinuarDocumentos()).toBe(true);
    expect(component.cerrandoModalDoc()).toBe(true);
    await vi.advanceTimersByTimeAsync(320);
    expect(component.modalDocAbierto()).toBe(false);
  });

  it('exige los cinco datos en paso 3 sin exigir documentos humanos', () => {
    component.paso.set(3);
    component.irPaso4();
    expect(component.paso()).toBe(3);
    component.mascotaForm.setValue(mascota);
    component.irPaso4();
    expect(component.paso()).toBe(4);
    expect(component.maxBeneficiarios()).toBe(0);
  });

  it.each([0, -1, NaN, Infinity])('rechaza peso no positivo o no finito: %s', peso => {
    component.mascotaForm.setValue({ ...mascota, peso });
    component.terminarContrato();
    expect(crear).not.toHaveBeenCalled();
  });

  it('rechaza campos que solo contienen espacios', () => {
    component.mascotaForm.setValue({ ...mascota, raza: '   ' });
    component.terminarContrato();
    expect(crear).not.toHaveBeenCalled();
  });

  it('envia mascota y mensualidad fija sin limitar edad ni enviar beneficiarios anteriores', () => {
    component.mascotaForm.setValue(mascota);
    component.benefArray.push(new FormBuilder().group({ nombre: 'Anterior' }));
    component.terminarContrato();
    expect(crear).toHaveBeenCalledWith({
      personaId: 1, planId: 4, fechaInicio: component.fechaInicio(),
      precioContratado: 365, mensualidadPactada: 30.42, frecuenciaPago: 'MENSUAL', mascota
    });
    expect(agregarBeneficiario).not.toHaveBeenCalled();
  });

  it('usa el precio y plazo personalizados del plan mutualista de mascotas', () => {
    component.seleccionarPlan({
      id: 5, nombre: 'Mutualista personalizado', tipoPlan: 'MUTUALISTA_MASCOTAS',
      articulosIncluidos: [], ...MUTUALISTA_MASCOTAS_DEFAULTS,
      precioTotal: 900, mensualidad: 150, duracionMeses: 6
    });
    component.fechaInicio.set('2028-08-31');
    component.mascotaForm.setValue(mascota);

    expect(component.fechaFinEstimada()).toBe('2029-02-28');
    component.terminarContrato();

    expect(crear).toHaveBeenCalledWith({
      personaId: 1, planId: 5, fechaInicio: '2028-08-31',
      precioContratado: 900, mensualidadPactada: 150, frecuenciaPago: 'MENSUAL', mascota
    });
  });

  it('calcula fin estimado a doce meses incluso para el 29 de febrero', () => {
    component.fechaInicio.set('2028-02-29');
    expect(component.fechaFinEstimada()).toBe('2029-02-28');
  });

  it('mantiene la carga pendiente hasta que se guarden ambas caras', () => {
    const result = new Subject<any>();
    subirIne.mockReturnValue(result);
    (component as any).ineAnversoFile = new File(['front'], 'front.jpg', { type: 'image/jpeg' });
    (component as any).ineReversoFile = new File(['back'], 'back.jpg', { type: 'image/jpeg' });

    void (component as any).subirIneCompleta();

    expect(component.subiendoDoc()).toBe(true);
    expect(component.puedeContinuarDocumentos()).toBe(false);
    result.next({ clave: 'INE' });
    expect(component.subiendoDoc()).toBe(false);
    expect(component.puedeContinuarDocumentos()).toBe(true);
    expect(actualizarPersona).not.toHaveBeenCalled();
  });

  it('permite reintentar si falla la carga de las dos caras', () => {
    const result = new Subject<any>();
    subirIne.mockReturnValue(result);
    (component as any).ineAnversoFile = new File(['front'], 'front.jpg', { type: 'image/jpeg' });
    (component as any).ineReversoFile = new File(['back'], 'back.jpg', { type: 'image/jpeg' });
    component.modalDocAbierto.set(true);

    void (component as any).subirIneCompleta();
    result.error(new Error('Error de red'));

    expect(component.subiendoDoc()).toBe(false);
    expect(component.puedeContinuarDocumentos()).toBe(false);
    expect(component.modalDocAbierto()).toBe(true);
    expect(component.errorDoc()).toContain('No se pudieron guardar');
  });
});

describe('Tarjetas de previsión', () => {
  it.each(['HUMANOS', 'MASCOTAS'] as const)('muestra el botón móvil de %s solo antes de la última tarjeta', tipoPlan => {
    TestBed.configureTestingModule({ providers: [
      provideRouter([]), FormBuilder,
      { provide: AuthService, useValue: {} },
      { provide: PersonaService, useValue: {} },
      { provide: DocumentoService, useValue: {} },
      { provide: IneImageScannerService, useValue: { liberar: vi.fn() } },
      { provide: HttpClient, useValue: {} },
      { provide: ContratoService, useValue: {} }
    ] });
    const inicio = vi.spyOn(CrearContratoComponent.prototype, 'ngOnInit').mockImplementation(() => {});
    const fixture = TestBed.createComponent(CrearContratoComponent);
    const component = fixture.componentInstance;
    const primerPlan = { id: 1, nombre: 'Primer plan', tipoPlan, precioTotal: 1000, mensualidad: 100, duracionMeses: 10, numeroBeneficiarios: 1, articulosIncluidos: [] };
    const ultimoPlan = { ...primerPlan, id: 2, nombre: 'Último plan' };
    component.loading.set(false);
    component.paso.set(3);
    component.tipoPlanActivo.set(tipoPlan);
    component.planes.set([primerPlan]);
    component.seleccionarPlan(primerPlan);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.human-plan-action').textContent).toContain('Plan seleccionado');
    expect(fixture.nativeElement.querySelector('.human-plan-mobile-actions')).toBeNull();

    component.planes.set([primerPlan, ultimoPlan]);
    fixture.detectChanges();
    const continuar = fixture.nativeElement.querySelector('.human-plan-mobile-actions button') as HTMLButtonElement;
    expect(continuar).not.toBeNull();
    const avanzar = vi.spyOn(component, 'irPaso4');
    continuar.click();
    expect(avanzar).toHaveBeenCalledOnce();

    component.seleccionarPlan(ultimoPlan);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.human-plan-mobile-actions')).toBeNull();
    inicio.mockRestore();
  });
});