"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileImage,
  FileText,
  Loader2,
  Paperclip,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ATTACHMENT_BUCKET,
  AttachmentCategory,
  DocumentAttachmentRow,
  formatFileSize,
  resolveFileAccessUrl,
} from "@/lib/attachments";
import { createClient } from "@/lib/supabase/client";
import {
  cn,
  formatDateTime,
  formatRelativeTime,
  getRoleLabel,
} from "@/lib/utils";

export interface AttachmentListProps {
  attachments: DocumentAttachmentRow[];
  emptyMessage?: string;
  highlightRelease?: boolean;
}

function getCategoryMeta(category: AttachmentCategory): {
  label: string;
  variant: "default" | "secondary" | "outline" | "success" | "warning";
} {
  switch (category) {
    case "release":
      return { label: "Released Document", variant: "success" };
    case "resubmission":
      return { label: "Resubmission", variant: "warning" };
    case "review":
      return { label: "Office Reviewed Copy", variant: "success" };
    case "submission":
    default:
      return { label: "Initial Submission", variant: "secondary" };
  }
}

function isImageMimeOrName(mimeType: string, fileName: string): boolean {
  const lower = (fileName || "").toLowerCase();
  return (
    (mimeType || "").toLowerCase().startsWith("image/") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg")
  );
}

export function AttachmentList({
  attachments,
  emptyMessage = "No files attached to this request yet.",
  highlightRelease = false,
}: AttachmentListProps) {
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  if (!attachments || attachments.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-muted/25 px-4 py-8 text-center">
        <Paperclip className="mb-2 h-7 w-7 text-muted-foreground/60" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      </div>
    );
  }

  const categoryOrder: Record<AttachmentCategory, number> = {
    release: 0,
    review: 1,
    resubmission: 2,
    submission: 3,
  };
  const orderedAttachments = [...attachments].sort((a, b) => {
    if (highlightRelease) {
      const releaseOrder = Number(b.category === "release") - Number(a.category === "release");
      if (releaseOrder) return releaseOrder;
    }
    return categoryOrder[a.category] - categoryOrder[b.category] ||
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  const latestOfficePdfId = orderedAttachments.find((att) =>
    att.category === "review" &&
    att.mime_type === "application/pdf" &&
    att.file_name.toLowerCase().endsWith(".pdf")
  )?.id;

  const handleOpenAttachment = async (att: DocumentAttachmentRow) => {
    setOpenError(null);
    setOpeningId(att.id);
    try {
      const supabase = createClient();
      const url = await resolveFileAccessUrl(supabase, att.file_path, ATTACHMENT_BUCKET);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      const reason = err?.message || "The file could not be retrieved from storage.";
      setOpenError(`Unable to open "${att.file_name}". ${reason}`);
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-3">
      {openError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words">{openError}</span>
        </div>
      )}

      <ul className="space-y-2.5" aria-label="Document attachments">
        {orderedAttachments.map((att) => {
          const isHighlightedRelease = highlightRelease && att.category === "release";
          const isLatestOfficePdf = att.id === latestOfficePdfId;
          const categoryMeta = getCategoryMeta(att.category);
          const uploaderName = att.uploaded_by_profile?.full_name?.trim() || null;
          const roleLabel = getRoleLabel(
            att.uploaded_by_profile?.role || att.uploader_role
          );
          const isOpening = openingId === att.id;
          const FileIcon = isHighlightedRelease
            ? CheckCircle2
            : isImageMimeOrName(att.mime_type, att.file_name)
              ? FileImage
              : FileText;

          return (
            <li
              key={att.id}
              className={cn(
                "flex min-w-0 flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between",
                isHighlightedRelease
                  ? "border-success/40 bg-success/10"
                  : isLatestOfficePdf
                    ? "border-success/40 bg-success/5"
                  : "border-border bg-card"
              )}
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div
                  className={cn(
                    "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                    isHighlightedRelease
                      ? "bg-success/20 text-success"
                      : isLatestOfficePdf
                        ? "bg-success/15 text-success"
                      : "bg-primary/10 text-primary"
                  )}
                >
                  <FileIcon className="h-4 w-4" aria-hidden="true" />
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <p
                      className="max-w-full truncate text-sm font-semibold text-foreground"
                      title={att.file_name}
                    >
                      {att.file_name}
                    </p>
                    <Badge variant={categoryMeta.variant} className="shrink-0 text-[11px]">
                      {categoryMeta.label}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    <span>
                      {uploaderName ? `${uploaderName} (${roleLabel})` : roleLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatFileSize(att.file_size)}</span>
                    <span aria-hidden="true">·</span>
                    <span title={formatDateTime(att.created_at)}>
                      {formatRelativeTime(att.created_at)}
                    </span>
                  </div>
                </div>
              </div>

              <Button
                type="button"
                variant={isHighlightedRelease || isLatestOfficePdf ? "default" : "outline"}
                size="sm"
                disabled={isOpening}
                onClick={() => void handleOpenAttachment(att)}
                className="w-full shrink-0 sm:w-auto"
              >
                {isOpening ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                )}
                View / Download
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default AttachmentList;
