"use client";

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  ATTACHMENT_BUCKET,
  MAX_ATTACHMENT_SIZE_BYTES,
  buildTemplateStoragePath,
  formatFileSize,
  formatRequirementsText,
  parseRequirementsText,
  resolveFileAccessUrl,
} from "@/lib/attachments";
import { createClient } from "@/lib/supabase/client";
import { formatDate } from "@/lib/utils";
import {
  Edit,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

const ACCEPTED_TEMPLATE_EXTENSIONS = ".pdf,.doc,.docx,.html";
const ALLOWED_TEMPLATE_EXT_SET = new Set([".pdf", ".doc", ".docx", ".html"]);

interface DocumentType {
  id: string;
  type_name: string;
  description: string | null;
  default_workflow_id: string | null;
  requirements: unknown;
  requires_attachment: boolean;
  template_file_name: string | null;
  template_file_path: string | null;
  is_active: boolean;
  created_at: string;
  workflow_templates?: { name: string } | null;
}

interface Workflow {
  id: string;
  name: string;
  is_active: boolean;
}

function validateTemplateFile(file: File): string | null {
  if (!file || file.size <= 0) {
    return `Template file "${file?.name || "unnamed"}" is empty.`;
  }
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return `Template file "${file.name}" exceeds the 10 MB maximum size limit.`;
  }
  const lastDot = file.name.lastIndexOf(".");
  const ext = lastDot > 0 ? file.name.slice(lastDot).toLowerCase() : "";
  if (!ALLOWED_TEMPLATE_EXT_SET.has(ext)) {
    return `Unsupported template format for "${file.name}". Supported types: PDF, DOC, DOCX, HTML.`;
  }
  return null;
}

function isManagedStoragePath(filePath: string | null | undefined): filePath is string {
  return Boolean(
    filePath &&
      !filePath.startsWith("/") &&
      !filePath.startsWith("http") &&
      !filePath.startsWith("blob:")
  );
}

export default function AdminDocumentTypesPage() {
  const [docTypes, setDocTypes] = useState<DocumentType[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DocumentType | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [workflowId, setWorkflowId] = useState("");
  const [requirementsText, setRequirementsText] = useState("");
  const [requiresAttachment, setRequiresAttachment] = useState(false);
  const [existingTemplateName, setExistingTemplateName] = useState<string | null>(null);
  const [existingTemplatePath, setExistingTemplatePath] = useState<string | null>(null);
  const [removeExistingTemplate, setRemoveExistingTemplate] = useState(false);
  const [templateFile, setTemplateFile] = useState<File | null>(null);
  const [previewingPath, setPreviewingPath] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<DocumentType | null>(null);
  const templateInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const load = async () => {
      const supabase = createClient();
      const [typesResult, workflowsResult] = await Promise.all([
        supabase
          .from("document_types")
          .select("*, workflow_templates ( name )")
          .order("type_name"),
        supabase
          .from("workflow_templates")
          .select("id, name, is_active")
          .order("name"),
      ]);
      if (typesResult.error) setError(typesResult.error.message);
      else setDocTypes((typesResult.data || []) as DocumentType[]);
      if (!workflowsResult.error) setWorkflows((workflowsResult.data || []) as Workflow[]);
      setLoading(false);
    };
    void load();
  }, []);

  const openForm = (type?: DocumentType) => {
    setError("");
    setEditing(type || null);
    setName(type?.type_name || "");
    setDescription(type?.description || "");
    setWorkflowId(type?.default_workflow_id || "");
    setRequirementsText(formatRequirementsText(type?.requirements));
    setRequiresAttachment(Boolean(type?.requires_attachment));
    setExistingTemplateName(type?.template_file_name || null);
    setExistingTemplatePath(type?.template_file_path || null);
    setRemoveExistingTemplate(false);
    setTemplateFile(null);
    if (templateInputRef.current) {
      templateInputRef.current.value = "";
    }
    setDialogOpen(true);
  };

  const handleTemplateInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    if (!file) {
      return;
    }
    const validationMsg = validateTemplateFile(file);
    if (validationMsg) {
      setError(validationMsg);
      if (templateInputRef.current) {
        templateInputRef.current.value = "";
      }
      return;
    }
    setError("");
    setTemplateFile(file);
    setRemoveExistingTemplate(false);
    if (templateInputRef.current) {
      templateInputRef.current.value = "";
    }
  };

  const previewStoredTemplate = async (filePath: string, fileName: string) => {
    setError("");
    setPreviewingPath(filePath);
    try {
      const supabase = createClient();
      const url = await resolveFileAccessUrl(supabase, filePath, ATTACHMENT_BUCKET);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setError(
        `Unable to preview "${fileName}": ${err?.message || "File could not be opened."}`
      );
    } finally {
      setPreviewingPath(null);
    }
  };

  const previewStagedTemplateFile = (file: File) => {
    const objectUrl = URL.createObjectURL(file);
    window.open(objectUrl, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  };

  const saveType = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError("");

    const supabase = createClient();
    const parsedRequirements = parseRequirementsText(requirementsText);

    const baseValues = {
      type_name: name.trim(),
      description: description.trim() || null,
      default_workflow_id: workflowId || null,
      requirements: parsedRequirements,
      requires_attachment: requiresAttachment,
    };

    if (editing) {
      let nextTemplateName = removeExistingTemplate ? null : existingTemplateName;
      let nextTemplatePath = removeExistingTemplate ? null : existingTemplatePath;

      if (templateFile) {
        const storagePath = buildTemplateStoragePath(editing.id, templateFile.name);
        const { error: uploadError } = await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .upload(storagePath, templateFile, {
            upsert: true,
            contentType: templateFile.type || undefined,
          });

        if (uploadError) {
          setError(`Failed to upload blank form template: ${uploadError.message}`);
          setSaving(false);
          return;
        }

        nextTemplateName = templateFile.name;
        nextTemplatePath = storagePath;
      }

      const { error: updateError } = await supabase
        .from("document_types")
        .update({
          ...baseValues,
          template_file_name: nextTemplateName,
          template_file_path: nextTemplatePath,
        })
        .eq("id", editing.id);

      if (updateError) {
        setError(
          updateError.message.includes("document_types_type_name_key")
            ? "A document type with this name already exists."
            : updateError.message
        );
        setSaving(false);
        return;
      }

      if (
        (templateFile || removeExistingTemplate) &&
        isManagedStoragePath(editing.template_file_path) &&
        editing.template_file_path !== nextTemplatePath
      ) {
        await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .remove([editing.template_file_path]);
      }
    } else {
      const insertResult = await supabase
        .from("document_types")
        .insert({
          ...baseValues,
          template_file_name: null,
          template_file_path: null,
          is_active: true,
        })
        .select("*")
        .single();

      if (insertResult.error || !insertResult.data) {
        const errMsg = insertResult.error?.message || "Failed to create document type.";
        setError(
          errMsg.includes("document_types_type_name_key")
            ? "A document type with this name already exists."
            : errMsg
        );
        setSaving(false);
        return;
      }

      const createdRow = insertResult.data as DocumentType;

      if (templateFile) {
        const storagePath = buildTemplateStoragePath(createdRow.id, templateFile.name);
        const { error: uploadError } = await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .upload(storagePath, templateFile, {
            upsert: true,
            contentType: templateFile.type || undefined,
          });

        if (uploadError) {
          setEditing(createdRow);
          setError(
            `Document type created, but template upload failed: ${uploadError.message}`
          );
          setSaving(false);
          return;
        }

        const { error: templateUpdateError } = await supabase
          .from("document_types")
          .update({
            template_file_name: templateFile.name,
            template_file_path: storagePath,
          })
          .eq("id", createdRow.id);

        if (templateUpdateError) {
          setEditing(createdRow);
          setError(
            `Document type created, but saving template metadata failed: ${templateUpdateError.message}`
          );
          setSaving(false);
          return;
        }
      }
    }

    const { data } = await supabase
      .from("document_types")
      .select("*, workflow_templates ( name )")
      .order("type_name");
    if (data) setDocTypes(data as DocumentType[]);
    setDialogOpen(false);
    setSaving(false);
  };

  const toggleActive = async (type: DocumentType) => {
    setError("");
    const nextActive = !type.is_active;
    const { error: updateError } = await createClient()
      .from("document_types")
      .update({ is_active: nextActive })
      .eq("id", type.id);
    if (updateError) setError(updateError.message);
    else {
      setDocTypes((items) =>
        items.map((item) =>
          item.id === type.id ? { ...item, is_active: nextActive } : item
        )
      );
    }
  };

  const deleteType = async () => {
    if (!deleting) return;
    setError("");
    const supabase = createClient();
    const { data: requests, error: requestError } = await supabase
      .from("documents")
      .select("id")
      .eq("document_type_id", deleting.id)
      .limit(1);
    if (requestError) {
      setError(requestError.message);
      return;
    }
    if (requests?.length) {
      setError(
        "This type is used by existing requests. Deactivate it instead so those records keep their category."
      );
      return;
    }

    const { error: deleteError } = await supabase
      .from("document_types")
      .delete()
      .eq("id", deleting.id);
    if (deleteError) {
      setError(deleteError.message);
    } else {
      if (isManagedStoragePath(deleting.template_file_path)) {
        await supabase.storage
          .from(ATTACHMENT_BUCKET)
          .remove([deleting.template_file_path]);
      }
      setDocTypes((items) => items.filter((item) => item.id !== deleting.id));
      setDeleting(null);
    }
  };

  const filteredTypes = docTypes.filter((type) =>
    `${type.type_name} ${type.description || ""}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  const parsedChecklistCount = parseRequirementsText(requirementsText).length;

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold">Document Types</h1>
            <p className="text-muted-foreground">
              Manage request categories, submission requirements, and downloadable form templates.
            </p>
          </div>
          <Button onClick={() => openForm()}>
            <Plus className="mr-2 h-4 w-4" />
            Add Document Type
          </Button>
        </div>

        {error && !dialogOpen && !deleting && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <Card>
          <CardContent className="pt-6">
            <div className="relative mb-6 max-w-md">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search document types"
                placeholder="Search by name or description"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="pl-10"
              />
            </div>

            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
              </div>
            ) : filteredTypes.length === 0 ? (
              <div className="py-12 text-center">
                <FileText className="mx-auto mb-4 h-12 w-12 text-muted-foreground/50" />
                <h3 className="mb-2 text-lg font-medium">No document types found</h3>
                <p className="text-muted-foreground">
                  Add a document type to make it available for requests.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Requirements / Form</TableHead>
                      <TableHead>Default Workflow</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTypes.map((type) => {
                      const reqCount = parseRequirementsText(
                        formatRequirementsText(type.requirements)
                      ).length;
                      const isPreviewingRowTemplate =
                        Boolean(type.template_file_path) &&
                        previewingPath === type.template_file_path;

                      return (
                        <TableRow key={type.id}>
                          <TableCell className="font-medium">{type.type_name}</TableCell>
                          <TableCell className="max-w-xs truncate">
                            {type.description || "—"}
                          </TableCell>
                          <TableCell>
                            <div className="flex max-w-xs flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className="tabular-nums">
                                {reqCount === 0
                                  ? "No checklist"
                                  : `${reqCount} ${reqCount === 1 ? "requirement" : "requirements"}`}
                              </Badge>
                              <Badge
                                variant={type.requires_attachment ? "default" : "outline"}
                              >
                                {type.requires_attachment
                                  ? "Required upload"
                                  : "Optional upload"}
                              </Badge>
                              {type.template_file_path && (
                                <button
                                  type="button"
                                  disabled={isPreviewingRowTemplate}
                                  onClick={() =>
                                    void previewStoredTemplate(
                                      type.template_file_path!,
                                      type.template_file_name || "Form template"
                                    )
                                  }
                                  title={`Preview ${type.template_file_name || "form template"}`}
                                  className="inline-flex max-w-[190px] items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20 disabled:opacity-60"
                                >
                                  {isPreviewingRowTemplate ? (
                                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                                  ) : (
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                  )}
                                  <span className="truncate">
                                    {type.template_file_name || "Form template"}
                                  </span>
                                </button>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {type.workflow_templates?.name || "Not configured"}
                          </TableCell>
                          <TableCell>
                            <Switch
                              checked={type.is_active}
                              onCheckedChange={() => void toggleActive(type)}
                              aria-label={`${type.is_active ? "Deactivate" : "Activate"} ${type.type_name}`}
                            />
                          </TableCell>
                          <TableCell>{formatDate(type.created_at)}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit ${type.type_name}`}
                              onClick={() => openForm(type)}
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${type.type_name}`}
                              className="text-destructive hover:text-destructive"
                              onClick={() => {
                                setError("");
                                setDeleting(type);
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto rounded-lg sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit document type" : "Add document type"}
            </DialogTitle>
            <DialogDescription>
              Set the category, requirements checklist, and downloadable blank form students see when making a request.
            </DialogDescription>
          </DialogHeader>

          <form id="document-type-form" onSubmit={saveType} className="min-w-0 space-y-4">
            {error && (
              <p
                role="alert"
                className="rounded-md bg-destructive/10 p-3 text-sm text-destructive"
              >
                {error}
              </p>
            )}

            <div className="space-y-2">
              <Label htmlFor="type-name">Name</Label>
              <Input
                id="type-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={255}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="type-description">Description</Label>
              <Textarea
                id="type-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={2}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="type-workflow">Default workflow</Label>
              <Select
                value={workflowId || "none"}
                onValueChange={(value) => setWorkflowId(value === "none" ? "" : value)}
              >
                <SelectTrigger id="type-workflow">
                  <SelectValue placeholder="Choose a workflow" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No workflow selected</SelectItem>
                  {workflows.map((workflow) => (
                    <SelectItem key={workflow.id} value={workflow.id}>
                      {workflow.name}
                      {workflow.is_active ? "" : " (inactive)"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!workflows.length && (
                <p className="text-xs text-muted-foreground">
                  Create a workflow before assigning one to this type.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor="type-requirements">Requirements checklist</Label>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {parsedChecklistCount}{" "}
                  {parsedChecklistCount === 1 ? "item" : "items"}
                </span>
              </div>
              <Textarea
                id="type-requirements"
                value={requirementsText}
                onChange={(event) => setRequirementsText(event.target.value)}
                placeholder={
                  "Enter one requirement per line, e.g.\nAccomplished and signed form\nCurrent Semester Certificate of Registration (COR)"
                }
                rows={4}
              />
              <p className="text-xs text-muted-foreground">
                One requirement per line. Students see this checklist before submitting.
              </p>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/25 p-3.5">
              <div className="min-w-0 space-y-0.5">
                <Label
                  htmlFor="type-requires-attachment"
                  className="cursor-pointer text-sm font-medium"
                >
                  Require file attachment on submission
                </Label>
                <p className="text-xs text-muted-foreground">
                  Students must upload at least one supporting file to submit this request.
                </p>
              </div>
              <Switch
                id="type-requires-attachment"
                checked={requiresAttachment}
                onCheckedChange={setRequiresAttachment}
              />
            </div>

            <div className="min-w-0 space-y-2.5">
              <Label htmlFor="type-template-file">Blank form template (optional)</Label>

              {existingTemplatePath && !removeExistingTemplate && !templateFile && (
                <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-sm font-medium text-foreground"
                        title={existingTemplateName || "Form template"}
                      >
                        {existingTemplateName || "Form template"}
                      </p>
                      <p className="text-xs text-muted-foreground">Current template</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={previewingPath === existingTemplatePath}
                      onClick={() =>
                        void previewStoredTemplate(
                          existingTemplatePath,
                          existingTemplateName || "Form template"
                        )
                      }
                    >
                      {previewingPath === existingTemplatePath ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Preview
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setRemoveExistingTemplate(true)}
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      Remove
                    </Button>
                  </div>
                </div>
              )}

              {removeExistingTemplate && !templateFile && existingTemplatePath && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate">
                    Current template ({existingTemplateName || "Form template"}) will be removed on save.
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    onClick={() => setRemoveExistingTemplate(false)}
                  >
                    <RotateCcw className="mr-1 h-3 w-3" />
                    Undo
                  </Button>
                </div>
              )}

              {templateFile && (
                <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-sm font-medium text-foreground"
                        title={templateFile.name}
                      >
                        {templateFile.name}
                      </p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {formatFileSize(templateFile.size)} · Ready to upload on save
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => previewStagedTemplateFile(templateFile)}
                    >
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                      Preview
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setTemplateFile(null)}
                    >
                      <X className="mr-1 h-3.5 w-3.5" />
                      Remove
                    </Button>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Input
                  ref={templateInputRef}
                  id="type-template-file"
                  type="file"
                  accept={ACCEPTED_TEMPLATE_EXTENSIONS}
                  onChange={handleTemplateInputChange}
                  disabled={saving}
                  className="cursor-pointer file:mr-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-primary"
                />
                <p className="text-xs text-muted-foreground">
                  Upload a blank downloadable form (PDF, DOC, DOCX, or HTML, max 10 MB).
                </p>
              </div>
            </div>
          </form>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" form="document-type-form" disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editing ? "Save changes" : "Create document type"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null);
            setError("");
          }
        }}
      >
        <AlertDialogContent className="w-[calc(100vw-2rem)] rounded-lg sm:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.type_name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Deletion is only available when no requests use this category. You can deactivate it to prevent new requests while preserving history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void deleteType();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete type
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DashboardLayout>
  );
}
