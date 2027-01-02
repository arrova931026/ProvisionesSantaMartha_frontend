import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../core/services/auth.service';
import { ContratoSeleccionService } from '../../core/services/contrato-seleccion.service';
import { PanelService } from '../../core/services/panel.service';
import { TarifaService } from '../../core/services/tarifa.service';
import { UsuarioService } from '../../core/services/usuario.service';
import { AgenteResumen, ClienteResumen } from '../../core/models/panel.model';
import { PanelAdminComponent } from './panel-admin';

describe('Panel administrativo: eliminar usuario', () => {
  const eliminar = vi.fn();
  const bajaAgente = vi.fn();
  const cliente: ClienteResumen = {
    personaId: 12, usuarioId: 34, nombre: 'Cliente de prueba', correo: 'cliente@example.com',
    contratosActivos: 0, beneficiariosRegistrados: 0, beneficiariosPermitidos: 0, beneficiariosDisponibles: 0
  };
  const agente: AgenteResumen = {
    usuarioId: 45, personaId: 46, username: 'agente.prueba',
    nombre: 'Agente de prueba', correo: 'agente@example.com'
  };

  function crear(rol: 'ADMIN' | 'AGENTE' | 'CLIENTE', personaSesionId = 999) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: {
        isAdmin: () => rol === 'ADMIN',
        isAdminOrAgente: () => rol === 'ADMIN' || rol === 'AGENTE',
        currentUser: () => ({ personaId: personaSesionId })
      } },
      { provide: PanelService, useValue: { clientes: () => of([cliente]), agentes: () => of([agente]) } },
      { provide: UsuarioService, useValue: { eliminarCliente: eliminar, darDeBajaAgente: bajaAgente } },
      { provide: TarifaService, useValue: {} },
      { provide: Router, useValue: {} },
      { provide: ContratoSeleccionService, useValue: {} }
    ] });
    const component = TestBed.runInInjectionContext(() => new PanelAdminComponent());
    component.clientes.set([cliente]);
    return component;
  }

  beforeEach(() => { eliminar.mockReset(); bajaAgente.mockReset(); });

  it('solo permite a ADMIN cargar y dar de baja agentes tras confirmar', () => {
    bajaAgente.mockReturnValue(of(undefined));
    const admin = crear('ADMIN');
    admin.cambiarVistaOperaciones('agentes');
    expect(admin.agentes()).toEqual([agente]);
    admin.abrirConfirmacionBajaAgente(agente);
    expect(bajaAgente).not.toHaveBeenCalled();
    admin.confirmarBajaAgente();
    expect(bajaAgente).toHaveBeenCalledWith(45);
    expect(admin.agentes()).toEqual([]);
    expect(admin.agenteDadoDeBajaMsg()).toContain('Agente de prueba');

    const agentUser = crear('AGENTE');
    agentUser.cambiarVistaOperaciones('agentes');
    agentUser.abrirConfirmacionBajaAgente(agente);
    expect(agentUser.vistaOperaciones()).toBe('contrato');
    expect(agentUser.agenteBajaPendiente()).toBeNull();
    expect(bajaAgente).toHaveBeenCalledTimes(1);
  });

  it('solo elimina después de confirmar y usa el id de persona', () => {
    eliminar.mockReturnValue(of(undefined));
    const component = crear('ADMIN');
    component.abrirModalEliminarUsuario(cliente);
    expect(eliminar).not.toHaveBeenCalled();
    component.confirmarEliminarUsuario();
    expect(eliminar).toHaveBeenCalledWith(12);
    expect(component.clientes()).toEqual([]);
    expect(component.clienteEliminarUsuario()).toBeNull();
    expect(component.usuarioEliminadoMsg()).toBe('Cliente y registros asociados eliminados correctamente.');
  });

  it('permite cancelar sin eliminar', () => {
    const component = crear('ADMIN');
    component.abrirModalEliminarUsuario(cliente);
    component.cerrarModalEliminarUsuario();
    component.confirmarEliminarUsuario();
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('permite a agentes y administradores eliminar clientes', () => {
    for (const rol of ['ADMIN', 'AGENTE'] as const) {
      const component = crear(rol);
      eliminar.mockReturnValue(of(undefined));
      component.abrirModalEliminarUsuario(cliente);
      component.confirmarEliminarUsuario();
      expect(eliminar).toHaveBeenCalledWith(12);
      eliminar.mockClear();
    }
  });

  it('excluye y protege al usuario de la sesión actual', () => {
    const self = crear('ADMIN', cliente.personaId);
    self.cargarClientes();
    expect(self.clientes()).toEqual([]);
    self.abrirModalEliminarUsuario(cliente);
    expect(self.clienteEliminarUsuario()).toBeNull();
    self.clienteEliminarUsuario.set(cliente);
    self.confirmarEliminarUsuario();
    expect(eliminar).not.toHaveBeenCalled();
  });

  it('permite eliminar clientes sin cuenta asociada', () => {
    const admin = crear('ADMIN');
    eliminar.mockReturnValue(of(undefined));
    admin.abrirModalEliminarUsuario({ ...cliente, usuarioId: null });
    admin.confirmarEliminarUsuario();
    expect(eliminar).toHaveBeenCalledWith(12);
    expect(admin.clientes()).toEqual([]);
    expect(admin.usuarioEliminadoMsg()).toBe('Cliente marcado como inactivo correctamente.');
  });

  it('mantiene el modal y muestra el error cuando el servidor rechaza la eliminación', () => {
    eliminar.mockReturnValue(throwError(() => ({ error: { message: 'El cliente tiene contratos.' } })));
    const component = crear('ADMIN');
    component.abrirModalEliminarUsuario(cliente);
    component.confirmarEliminarUsuario();
    expect(component.errorEliminarUsuario()).toBe('El cliente tiene contratos.');
    expect(component.clienteEliminarUsuario()).toEqual(cliente);
    expect(component.clientes()).toEqual([cliente]);
  });
});