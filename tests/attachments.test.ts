import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTACHMENT_BUCKET,
  validateAttachmentFiles,
  sanitizeStorageFileName,
  buildAttachmentStoragePath,
  buildTemplateStoragePath,
  normalizeAllowedActions,
  parseRequirementsText,
  formatRequirementsText,
  formatFileSize,
  resolveFileAccessUrl,
} from "../src/lib/attachments";
import {
  putLocalFile,
  getLocalFileBlob,
  createLocalFileUrl,
  removeLocalFiles,
} from "../src/lib/supabase/localFileStore";

test("validateAttachmentFiles accepts valid PDF/image/DOCX batches and rejects empty, oversized, bad-extension, bad-MIME, or >5 files", () => {
  assert.equal(
    validateAttachmentFiles([
      { name: "inc-form.pdf", size: 120_000, type: "application/pdf" },
      { name: "grade-slip.JPG", size: 500_000, type: "image/jpeg" },
      { name: "legacy.docx", size: 45_000, type: "" },
      { name: "no-mime.doc", size: 30_000 },
    ]),
    null
  );
  assert.match(validateAttachmentFiles([{ name: "empty.pdf", size: 0, type: "application/pdf" }]) || "", /empty/i);
  assert.match(validateAttachmentFiles([{ name: "huge.pdf", size: 11 * 1024 * 1024, type: "application/pdf" }]) || "", /10 MB/i);
  assert.match(validateAttachmentFiles([{ name: "payload.exe", size: 1024, type: "application/octet-stream" }]) || "", /supported|type|format/i);
  assert.match(validateAttachmentFiles([{ name: "payload.pdf", size: 1024, type: "text/html" }]) || "", /supported|type|format|mime/i);
  assert.match(
    validateAttachmentFiles(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.pdf`, size: 100, type: "application/pdf" }))) || "",
    /5 files/i
  );
});

test("sanitizeStorageFileName strips unsafe URL characters while keeping extension", () => {
  const clean = sanitizeStorageFileName("Juan (Final) Grade Slip #1.pdf");
  assert.match(clean, /^[a-zA-Z0-9._-]+$/);
  assert.ok(clean.endsWith(".pdf"));
  const path = buildAttachmentStoragePath("doc-123", "Juan (Final) Grade Slip #1.pdf");
  assert.ok(path.startsWith("requests/doc-123/"));
  const templatePath = buildTemplateStoragePath("type-456", "Completion Form (2026).docx");
  assert.ok(templatePath.startsWith("templates/type-456/"));
  assert.ok(templatePath.endsWith(".docx"));
});

test("normalizeAllowedActions handles string arrays, boolean maps, and nullish values", () => {
  assert.deepEqual(normalizeAllowedActions(["receive", "return"]), ["receive", "return"]);
  assert.deepEqual(normalizeAllowedActions({ receive: true, reject: false, approve: true }), ["receive", "approve"]);
  assert.deepEqual(normalizeAllowedActions(null), []);
});

test("parseRequirementsText and formatRequirementsText round-trip cleanly", () => {
  const parsed = parseRequirementsText("  Signed INC Form \n\n Copy of Grades \n ");
  assert.deepEqual(parsed, ["Signed INC Form", "Copy of Grades"]);
  assert.equal(formatRequirementsText(parsed), "Signed INC Form\nCopy of Grades");
  assert.equal(formatRequirementsText(null), "");
  assert.equal(formatFileSize(1536), "1.5 KB");
});

test("resolveFileAccessUrl returns direct paths/URLs and creates signed URLs for storage keys", async () => {
  assert.equal(await resolveFileAccessUrl({}, "/templates/inc-form.pdf"), "/templates/inc-form.pdf");
  assert.equal(await resolveFileAccessUrl({}, "https://example.edu/form.pdf"), "https://example.edu/form.pdf");

  let requestedBucket = "";
  let requestedPath = "";
  let requestedExpiry = 0;
  const mockSupabase = {
    storage: {
      from(bucket: string) {
        requestedBucket = bucket;
        return {
          async createSignedUrl(path: string, expiresIn: number) {
            requestedPath = path;
            requestedExpiry = expiresIn;
            return { data: { signedUrl: `https://storage.example.edu/signed/${path}` }, error: null };
          },
        };
      },
    },
  };

  const signed = await resolveFileAccessUrl(mockSupabase, "requests/doc-1/file.pdf");
  assert.equal(requestedBucket, ATTACHMENT_BUCKET);
  assert.equal(requestedPath, "requests/doc-1/file.pdf");
  assert.equal(requestedExpiry, 3600);
  assert.equal(signed, "https://storage.example.edu/signed/requests/doc-1/file.pdf");
});

test("localFileStore works in Node/SSR without indexedDB via memory fallback", async () => {
  const blob = new Blob(["hello world"], { type: "application/pdf" });
  await putLocalFile("document-files", "requests/doc-1/test.pdf", blob);
  const loaded = await getLocalFileBlob("document-files", "requests/doc-1/test.pdf");
  assert.ok(loaded);
  assert.equal(await loaded.text(), "hello world");
  const objectUrl = await createLocalFileUrl("document-files", "requests/doc-1/test.pdf");
  assert.ok(objectUrl && objectUrl.startsWith("blob:"));
  URL.revokeObjectURL(objectUrl);
  await removeLocalFiles("document-files", ["requests/doc-1/test.pdf"]);
  assert.equal(await getLocalFileBlob("document-files", "requests/doc-1/test.pdf"), null);
  assert.equal(await createLocalFileUrl("document-files", "requests/doc-1/test.pdf"), null);
});
