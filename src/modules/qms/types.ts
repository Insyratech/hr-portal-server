import type { QmsSubmissionStatus } from './submission-transitions';

export type QmsAccessLevel = 'DEPARTMENT_INCHARGE' | 'HIGH_AUTHORITY';

export type QmsDocumentLifecycleStatus =
  | 'REGISTERED'
  | 'EFFECTIVE'
  | 'OBSOLETE'
  | 'ARCHIVED';

export type QmsConfidentialityLevel = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED';

export type QmsSubmissionKind = 'NEW_DOCUMENT' | 'REVISION';

export type QmsVersionStatus =
  | 'APPROVED'
  | 'EFFECTIVE'
  | 'SUPERSEDED'
  | 'OBSOLETE'
  | 'ARCHIVED';

export type QmsApprovalDecision = 'REQUEST_CHANGES' | 'REJECT' | 'APPROVE' | 'PUBLISH';

export type QmsDepartment = {
  id: string;
  parentCode: string | null;
  parentName: string | null;
  code: string;
  name: string;
  gcsFolderPrefix: string;
  storageSaEmail: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type QmsDocumentType = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type QmsEmployeeOption = {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
};

export type QmsAssignment = {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  employeeEmail: string;
  accessLevel: QmsAccessLevel;
  departmentId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  isActive: boolean;
  notes: string;
  assignedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type QmsMyAccess = {
  highAuthority: boolean;
  departments: Array<{
    id: string;
    code: string;
    name: string;
    gcsFolderPrefix: string;
  }>;
  canManageAssignments: boolean;
  hasPortalAccess: boolean;
  formDepartments: QmsMyAccess['departments'];
};

export type QmsDocumentListItem = {
  id: string;
  documentCode: string;
  documentName: string;
  fileNumber: string | null;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  documentTypeId: string;
  documentTypeCode: string;
  documentTypeName: string;
  ownerEmployeeId: string | null;
  ownerEmployeeName: string | null;
  lifecycleStatus: QmsDocumentLifecycleStatus;
  confidentialityLevel: QmsConfidentialityLevel;
  currentVersionId: string | null;
  currentRevisionLabel: string | null;
  createdAt: string;
  updatedAt: string;
};

export type QmsDocumentDetail = QmsDocumentListItem;

export type QmsApproval = {
  id: string;
  submissionId: string;
  decision: QmsApprovalDecision;
  comment: string;
  actorEmployeeId: string;
  actorEmployeeName: string;
  createdAt: string;
};

export type QmsSubmission = {
  id: string;
  submissionKind: QmsSubmissionKind;
  status: QmsSubmissionStatus;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  documentId: string | null;
  documentCode: string | null;
  documentName: string | null;
  documentTypeId: string | null;
  documentTypeCode: string | null;
  documentTypeName: string | null;
  proposedDocumentCode: string | null;
  proposedDocumentName: string | null;
  changeReason: string;
  storageObjectId: string | null;
  hasUploadedFile: boolean;
  originalFileName: string | null;
  contentType: string | null;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string | null;
  resultingVersionId: string | null;
  approvals: QmsApproval[];
  createdAt: string;
  updatedAt: string;
};

export type QmsDocumentVersion = {
  id: string;
  documentId: string;
  revisionNumber: number;
  revisionLabel: string;
  versionStatus: QmsVersionStatus;
  storageObjectId: string;
  objectKey: string;
  originalFileName: string;
  contentType: string;
  sizeBytes: number;
  changeReason: string;
  approvedBy: string;
  approvedByName: string;
  approvedAt: string;
  effectiveAt: string | null;
  sourceSubmissionId: string | null;
  createdAt: string;
};
