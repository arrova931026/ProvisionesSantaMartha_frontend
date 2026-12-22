export type IneScanStatus =
  | 'VALID_INE'
  | 'INVALID_DOCUMENT'
  | 'LOW_IMAGE_QUALITY'
  | 'UNSUPPORTED_INE_MODEL'
  | 'DOCUMENT_UNCERTAIN'
  | 'INCOMPLETE_DATA'
  | 'PROCESSING_ERROR';

export interface IneScanResponse {
  status: IneScanStatus;
  classificationConfidence: number;
  fullName: string | null;
  address: string | null;
  birthDate: string | null;
  curp: string | null;
  fieldConfidence: Record<string, number>;
  fieldsToReview: string[];
  warnings: string[];
  scanToken: string | null;
}

export interface IneScannerPoint {
  x: number;
  y: number;
}

export interface IneFrameAnalysis {
  corners: IneScannerPoint[];
  detected: boolean;
  aspectRatio: number;
  sharpness: number;
  brightness: number;
  centered: boolean;
  sizeValid: boolean;
  perspectiveValid: boolean;
  ready: boolean;
  hint: string;
}