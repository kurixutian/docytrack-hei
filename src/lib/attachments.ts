export const ATTACHMENT_BUCKET = "document-files";
export const MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_UPLOAD = 5;
export const ACCEPTED_ATTACHMENT_EXTENSIONS = ".pdf,.png,.jpg,.jpeg,.doc,.docx";

export type AttachmentCategory = "submission" | "resubmission" | "review" | "release";

export interface DocumentAttachmentRow {
  id: string;
  document_id: string;
  uploaded_by: string | null;
  uploader_role: string;
  category: AttachmentCategory;
  file_name: string;
  file_path: string;
  file_size: number;
  mime_type: string;
  created_at: string;
  uploaded_by_profile?: { full_name: string; role: string } | null;
}

const ALLOWED_EXTENSION_SET = new Set(
  ACCEPTED_ATTACHMENT_EXTENSIONS.split(",").map((ext) => ext.trim().toLowerCase())
);

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function getFileExtension(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() || "";
  const lastDot = base.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === base.length - 1) {
    return "";
  }
  return base.slice(lastDot).toLowerCase();
}

export function validateAttachmentFiles(
  files: Array<{ name: string; size: number; type?: string }>
): string | null {
  if (!Array.isArray(files) || files.length === 0) {
    return null;
  }

  if (files.length > MAX_ATTACHMENTS_PER_UPLOAD) {
    return `You can upload up to ${MAX_ATTACHMENTS_PER_UPLOAD} files at a time.`;
  }

  for (const file of files) {
    if (!file || typeof file.size !== "number" || file.size <= 0) {
      return `File "${file?.name || "unnamed"}" is empty.`;
    }

    if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
      return `File "${file.name}" exceeds the 10 MB maximum size limit.`;
    }

    const ext = getFileExtension(file.name || "");
    if (!ALLOWED_EXTENSION_SET.has(ext)) {
      return `Unsupported file format for "${file.name}". Supported types: PDF, PNG, JPG, JPEG, DOC, DOCX.`;
    }

    const normalizedMime = typeof file.type === "string" ? file.type.trim().toLowerCase() : "";
    if (normalizedMime.length > 0 && !ALLOWED_MIME_TYPES.has(normalizedMime)) {
      return `Unsupported file type "${file.type?.trim()}" for "${file.name}". Supported types: PDF, PNG, JPG, JPEG, DOC, DOCX.`;
    }
  }

  return null;
}

export function sanitizeStorageFileName(fileName: string): string {
  const leaf = (fileName || "").split(/[/\\]/).pop()?.trim() || "file";
  const lastDot = leaf.lastIndexOf(".");

  const rawBase = lastDot > 0 ? leaf.slice(0, lastDot) : leaf;
  const rawExt = lastDot > 0 ? leaf.slice(lastDot).toLowerCase() : "";

  const cleanBase = rawBase
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");

  const cleanExt = /^\.[a-z0-9]+$/.test(rawExt) ? rawExt : "";

  return `${cleanBase || "file"}${cleanExt}`;
}

function sanitizeSegment(segment: string): string {
  return (segment || "").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "unknown";
}

function createUniquePrefix(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildAttachmentStoragePath(documentId: string, fileName: string): string {
  return `requests/${sanitizeSegment(documentId)}/${createUniquePrefix()}-${sanitizeStorageFileName(fileName)}`;
}

export function buildTemplateStoragePath(docTypeId: string, fileName: string): string {
  return `templates/${sanitizeSegment(docTypeId)}/${createUniquePrefix()}-${sanitizeStorageFileName(fileName)}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = Number((bytes / 1024).toFixed(1));
    return `${kb} KB`;
  }
  const mb = Number((bytes / (1024 * 1024)).toFixed(1));
  return `${mb} MB`;
}

export function parseRequirementsText(input: string): string[] {
  if (!input || typeof input !== "string") {
    return [];
  }
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function formatRequirementsText(items: unknown): string {
  if (Array.isArray(items)) {
    return items
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .join("\n");
  }
  if (typeof items === "string") {
    return parseRequirementsText(items).join("\n");
  }
  return "";
}

export function normalizeAllowedActions(raw: unknown): string[] {
  if (!raw) {
    return [];
  }

  if (typeof raw === "string") {
    try {
      return normalizeAllowedActions(JSON.parse(raw));
    } catch {
      return [];
    }
  }

  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  if (typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([action]) => action);
  }

  return [];
}

export async function resolveFileAccessUrl(
  supabase: any,
  filePath: string,
  bucket: string = ATTACHMENT_BUCKET
): Promise<string> {
  if (!filePath) {
    throw new Error("File path is missing.");
  }

  if (
    filePath.startsWith("/") ||
    filePath.startsWith("http") ||
    filePath.startsWith("blob:")
  ) {
    return filePath;
  }

  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(filePath, 3600);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Unable to generate signed file URL.");
  }

  return data.signedUrl;
}
