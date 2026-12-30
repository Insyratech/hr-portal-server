import { randomUUID } from 'node:crypto';
import type { HrDataClient } from '../../db/hr-client';
import { API_ERROR_CODES } from '../../shared/constants/error-codes';
import { AppError } from '../../shared/errors/app-error';
import type { RequestUser } from '../../shared/types/request-user';
import { canManageLots, type RequestMeta } from './access';
import { assertPdfBuffer, decodeBase64Payload } from './sop-zstd';
import type { InventoryLotDocument, InventoryLotDocumentKind, InventoryLotDocumentPdf } from './types';

const DOCUMENT_BUCKET = 'inventory-lot-documents';
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const KINDS: InventoryLotDocumentKind[] = ['sds', 'coa', 'tds'];

type DocumentRow = {
  id: string;
  lot_id: string;
  kind: InventoryLotDocumentKind;
  file_name: string;
  storage_path: string;
  content_type: string;
  size_bytes: number;
  created_at: string;
};

function requireKind(value: string): InventoryLotDocumentKind {
  if (value === 'sds' || value === 'coa' || value === 'tds') return value;
  throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Document type must be SDS, COA, or TDS.', 400);
}

function mapDocument(row: DocumentRow): InventoryLotDocument {
  return {
    id: row.id,
    lotId: row.lot_id,
    kind: row.kind,
    fileName: row.file_name,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  };
}

export function createInventoryLotDocumentsService(supabase: HrDataClient) {
  return {
    async listDocuments(actor: RequestUser, lotId: string): Promise<InventoryLotDocument[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view lots.', 403);
      }
      const { data, error } = await supabase
        .from('inventory_lot_documents')
        .select('id, lot_id, kind, file_name, storage_path, content_type, size_bytes, created_at')
        .eq('lot_id', lotId)
        .order('kind');
      if (error) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to list lot documents.', 500);
      }
      return ((data ?? []) as DocumentRow[]).map(mapDocument);
    },

    async uploadDocument(
      actor: RequestUser,
      input: {
        lotIds: string[];
        kind: string;
        fileName: string;
        contentBase64: string;
      },
      _meta: RequestMeta = {},
    ): Promise<InventoryLotDocument[]> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot upload lot documents.', 403);
      }
      const kind = requireKind(input.kind);
      const lotIds = [...new Set(input.lotIds.map((id) => id.trim()).filter(Boolean))];
      if (lotIds.length === 0) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'Select the received lot.', 400);
      }
      const fileName = input.fileName.trim();
      const pdf = decodeBase64Payload(input.contentBase64);
      if (pdf.length <= 0 || pdf.length > MAX_PDF_BYTES) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'PDF must be between 1 byte and 10 MB.', 400);
      }
      assertPdfBuffer(pdf, fileName);

      const { data: lots, error: lotError } = await supabase
        .from('inventory_lots')
        .select('id')
        .in('id', lotIds);
      if (lotError || (lots ?? []).length !== lotIds.length) {
        throw new AppError(API_ERROR_CODES.VALIDATION_ERROR, 'One or more received lots were not found.', 400);
      }

      const storagePath = `${lotIds[0]}/${kind}-${randomUUID()}.pdf`;
      const { error: storageError } = await supabase.storage.from(DOCUMENT_BUCKET).upload(storagePath, pdf, {
        contentType: 'application/pdf',
        upsert: false,
      });
      if (storageError) {
        throw new AppError(
          API_ERROR_CODES.INTERNAL_ERROR,
          storageError.message || 'Failed to store the PDF.',
          500,
        );
      }

      const { error: deleteError } = await supabase
        .from('inventory_lot_documents')
        .delete()
        .in('lot_id', lotIds)
        .eq('kind', kind);
      if (deleteError) {
        await supabase.storage.from(DOCUMENT_BUCKET).remove([storagePath]);
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to replace the previous PDF.', 500);
      }

      const { data, error } = await supabase
        .from('inventory_lot_documents')
        .insert(
          lotIds.map((lotId) => ({
            lot_id: lotId,
            kind,
            file_name: fileName,
            storage_path: storagePath,
            content_type: 'application/pdf',
            size_bytes: pdf.length,
            uploaded_by: actor.employeeId,
          })),
        )
        .select('id, lot_id, kind, file_name, storage_path, content_type, size_bytes, created_at');
      if (error || !data) {
        await supabase.storage.from(DOCUMENT_BUCKET).remove([storagePath]);
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, error?.message ?? 'Failed to save the PDF.', 500);
      }
      return (data as DocumentRow[]).map(mapDocument);
    },

    async getDocumentPdf(
      actor: RequestUser,
      lotId: string,
      kindValue: string,
    ): Promise<InventoryLotDocumentPdf> {
      if (!canManageLots(actor)) {
        throw new AppError(API_ERROR_CODES.FORBIDDEN, 'You cannot view lots.', 403);
      }
      const kind = requireKind(kindValue);
      const { data, error } = await supabase
        .from('inventory_lot_documents')
        .select('id, lot_id, kind, file_name, storage_path, content_type, size_bytes, created_at')
        .eq('lot_id', lotId)
        .eq('kind', kind)
        .maybeSingle();
      if (error || !data) {
        throw new AppError(API_ERROR_CODES.NOT_FOUND, 'Document not found.', 404);
      }
      const row = data as DocumentRow;
      const downloaded = await supabase.storage.from(DOCUMENT_BUCKET).download(row.storage_path);
      if (downloaded.error || !downloaded.data) {
        throw new AppError(API_ERROR_CODES.INTERNAL_ERROR, 'Failed to load the PDF.', 500);
      }
      const buffer = Buffer.from(await downloaded.data.arrayBuffer());
      return {
        fileName: row.file_name,
        contentType: 'application/pdf',
        contentBase64: buffer.toString('base64'),
      };
    },
  };
}

export { KINDS as LOT_DOCUMENT_KINDS };
