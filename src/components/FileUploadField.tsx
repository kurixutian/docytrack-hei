"use client";

import { ChangeEvent, DragEvent, useId, useRef, useState } from "react";
import { AlertCircle, FileImage, FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  ACCEPTED_ATTACHMENT_EXTENSIONS,
  MAX_ATTACHMENTS_PER_UPLOAD,
  formatFileSize,
  validateAttachmentFiles,
} from "@/lib/attachments";
import { cn } from "@/lib/utils";

export interface FileUploadFieldProps {
  files: File[];
  onChange: (files: File[]) => void;
  required?: boolean;
  maxFiles?: number;
  label?: string;
  helperText?: string;
  disabled?: boolean;
  error?: string | null;
}

function isImageFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    file.type.startsWith("image/") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg")
  );
}

export function FileUploadField({
  files,
  onChange,
  required = false,
  maxFiles = MAX_ATTACHMENTS_PER_UPLOAD,
  label,
  helperText,
  disabled = false,
  error = null,
}: FileUploadFieldProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const effectiveMaxFiles = Math.min(Math.max(1, maxFiles), MAX_ATTACHMENTS_PER_UPLOAD);
  const atLimit = files.length >= effectiveMaxFiles;
  const isInteractive = !disabled && !atLimit;
  const displayError = error || validationError;

  const mergeAndValidateFiles = (incoming: File[]) => {
    if (!incoming.length || disabled) {
      return;
    }

    const existingKeys = new Set(
      files.map((f) => `${f.name}::${f.size}::${f.lastModified}`)
    );
    const uniqueIncoming = incoming.filter(
      (f) => !existingKeys.has(`${f.name}::${f.size}::${f.lastModified}`)
    );

    if (uniqueIncoming.length === 0) {
      setValidationError(null);
      return;
    }

    const combined = [...files, ...uniqueIncoming];

    if (combined.length > effectiveMaxFiles) {
      setValidationError(
        `You can upload up to ${effectiveMaxFiles} file${effectiveMaxFiles === 1 ? "" : "s"} at a time.`
      );
      return;
    }

    const message = validateAttachmentFiles(combined);
    if (message) {
      setValidationError(message);
      return;
    }

    setValidationError(null);
    onChange(combined);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    mergeAndValidateFiles(selected);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const handleDragEnter = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (isInteractive) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (isInteractive) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    if (!isInteractive) {
      return;
    }
    const dropped = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    mergeAndValidateFiles(dropped);
  };

  const handleRemoveFile = (indexToRemove: number) => {
    if (disabled) {
      return;
    }
    const nextFiles = files.filter((_, idx) => idx !== indexToRemove);
    setValidationError(validateAttachmentFiles(nextFiles));
    onChange(nextFiles);
  };

  return (
    <div className="w-full min-w-0 space-y-2.5">
      {label && (
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <Label htmlFor={inputId} className="text-sm font-medium text-foreground">
            {label}
            {required && (
              <span className="ml-1 text-destructive" aria-hidden="true">
                *
              </span>
            )}
            {required && <span className="sr-only"> (required)</span>}
          </Label>
          <span className="text-xs tabular-nums text-muted-foreground">
            {files.length}/{effectiveMaxFiles} selected
          </span>
        </div>
      )}

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple={effectiveMaxFiles > 1}
        accept={ACCEPTED_ATTACHMENT_EXTENSIONS}
        disabled={!isInteractive}
        onChange={handleInputChange}
        className="sr-only"
      />

      <button
        type="button"
        disabled={!isInteractive}
        onClick={() => inputRef.current?.click()}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        aria-describedby={helperText ? `${inputId}-helper` : undefined}
        className={cn(
          "flex w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors",
          isInteractive
            ? "cursor-pointer border-border bg-muted/35 hover:border-primary/60 hover:bg-primary/5"
            : "cursor-not-allowed border-border/70 bg-muted/20 opacity-65",
          isDragging && isInteractive && "border-primary bg-primary/10",
          displayError && "border-destructive/60 bg-destructive/5"
        )}
      >
        <div
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-full border bg-background text-primary transition-colors",
            displayError && "border-destructive/30 text-destructive"
          )}
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium text-foreground">
          {atLimit
            ? `Maximum of ${effectiveMaxFiles} file${effectiveMaxFiles === 1 ? "" : "s"} attached`
            : "Tap to choose files or drag and drop"}
        </p>
        <p className="text-xs text-muted-foreground">
          PDF, PNG, JPG, JPEG, DOC, DOCX · Max 10 MB per file
        </p>
      </button>

      {helperText && (
        <p id={`${inputId}-helper`} className="text-xs leading-relaxed text-muted-foreground">
          {helperText}
        </p>
      )}

      {displayError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{displayError}</span>
        </div>
      )}

      {files.length > 0 && (
        <ul className="space-y-2" aria-label="Selected attachments">
          {files.map((file, index) => {
            const Icon = isImageFile(file) ? FileImage : FileText;
            return (
              <li
                key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                className="flex min-w-0 items-center justify-between gap-2.5 rounded-xl border bg-card px-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-sm font-medium text-foreground"
                      title={file.name}
                    >
                      {file.name}
                    </p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {formatFileSize(file.size)}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  onClick={() => handleRemoveFile(index)}
                  aria-label={`Remove ${file.name}`}
                  className="h-8 w-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export default FileUploadField;
