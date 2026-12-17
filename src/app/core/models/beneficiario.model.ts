export interface Beneficiario {
  id: number;
  contratoId: number;
  personaId: number;
  nombre?: string;
  apPaterno?: string;
  apMaterno?: string;
  nombreCompleto: string;
  parentesco?: string;
  parentescoId?: number;
  porcentajeCobertura?: number;
  esTitular?: boolean;
  telefono?: string;
  correo?: string;
  caracteristicas?: string;
  fotoUrl?: string;
  peso?: number;
  raza?: string;
  edad?: number;
}

// Alias used by ContratoService and plan-funerario
export type BeneficiarioResponse = Beneficiario;
