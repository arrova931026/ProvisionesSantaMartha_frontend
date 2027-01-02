export interface PanelDashboard {
  ingresosMensuales: number;
  contratosActivos: number;
  pagosPendientes: number;
  montoPendiente: number;
  renovaciones: number;
}

export interface PanelFinanzas {
  sociosMorosos: number;
  montoVencido: number;
  serviciosEnProceso: number;
  serviciosMes: number;
  pagosHoy: number;
  ingresosHoy: number;
  contratosVigentes: number;
  contratosSuspendidos: number;
  contratosVencidos: number;
  contratosCancelados: number;
}

export interface ClienteResumen {
  personaId: number;
  usuarioId: number | null;
  nombre: string;
  correo: string;
  contratosActivos: number;
  beneficiariosRegistrados: number;
  beneficiariosPermitidos: number;
  beneficiariosDisponibles: number;
}

export interface AgenteResumen {
  usuarioId: number;
  personaId: number;
  username: string;
  nombre: string;
  correo: string | null;
}
