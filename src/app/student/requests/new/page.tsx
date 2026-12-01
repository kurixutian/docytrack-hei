"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { formatDate, getStatusLabel, getStatusColor, generateTrackingNumber, generatePublicLookupToken, cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { FileUploadField } from "@/components/FileUploadField";
import {
  ATTACHMENT_BUCKET,
  buildAttachmentStoragePath,
  resolveFileAccessUrl,
  validateAttachmentFiles,
} from "@/lib/attachments";
import {
  FileText,
  Loader2,
  ArrowLeft,
  CheckCircle,
  CheckCircle2,
  AlertCircle,
  Download,
  ClipboardList,
  User,
} from "lucide-react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

const submissionSchema = z.object({
  student_id: z.string().min(1, "Student ID is required"),
  student_name: z.string().min(1, "Full name is required"),
  student_email: z.string().email("Invalid email address"),
  college: z.string().min(1, "College is required"),
  department_id: z.string().min(1, "Department is required"),
  program: z.string().min(1, "Program is required"),
  year_level: z.coerce.number().min(1).max(10),
  document_type_id: z.string().min(1, "Document type is required"),
  purpose: z.string().min(10, "Purpose must be at least 10 characters"),
  additional_info: z.string().optional(),
});

type SubmissionForm = z.infer<typeof submissionSchema>;

interface DocumentType {
  id: string;
  type_name: string;
  description: string | null;
  requirements?: string[] | null;
  requires_attachment?: boolean;
  template_file_name?: string | null;
  template_file_path?: string | null;
}

function resolveMimeType(file: File): string {
  if (file.type && file.type.trim()) {
    return file.type.trim();
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".doc")) return "application/msword";
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return "application/octet-stream";
}

interface Department {
  id: string;
  department_code: string;
  department_name: string;
  college: string;
}

interface CourseOption {
  id: string;
  course_code: string;
  course_name: string;
  department_id: string;
  is_active?: boolean;
}

export default function NewRequestPage() {
  const router = useRouter();
  const { profile } = useAuth();
  const [documentTypes, setDocumentTypes] = useState<DocumentType[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [trackingNumber, setTrackingNumber] = useState("");

  const form = useForm<SubmissionForm>({
    resolver: zodResolver(submissionSchema),
    defaultValues: {
      student_id: profile?.student_id || "",
      student_name: profile?.full_name || "",
      student_email: profile?.email || "",
      college: profile?.college || "",
      department_id: "",
      program: profile?.program || "",
      year_level: profile?.year_level || 1,
      document_type_id: "",
      purpose: "",
      additional_info: "",
    },
  });

  const selectedDocTypeId = form.watch("document_type_id");
  const selectedDocType = documentTypes.find((t) => t.id === selectedDocTypeId);

  useEffect(() => {
    fetchDocumentTypes();
    fetchDepartments();
    fetchCourses();
  }, []);

  // Route academic requests to the student's own department unless they
  // explicitly choose another department in the request form.
  useEffect(() => {
    if (profile?.department_id && !form.getValues("department_id")) {
      form.setValue("department_id", profile.department_id, { shouldValidate: true });
    }
  }, [profile?.department_id, form]);

  const fetchDocumentTypes = async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("document_types")
      .select("*")
      .eq("is_active", true)
      .order("type_name");
    if (!error && data) {
      setDocumentTypes(
        data.map((item) => ({
          id: item.id,
          type_name: item.type_name,
          description: item.description,
          requirements: Array.isArray(item.requirements)
            ? item.requirements.filter((req): req is string => typeof req === "string")
            : null,
          requires_attachment: Boolean(item.requires_attachment),
          template_file_name: item.template_file_name,
          template_file_path: item.template_file_path,
        }))
      );
    }
  };

  const fetchDepartments = async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("departments")
      .select("*")
      .order("department_name");
    if (!error && data) {
      setDepartments(
        data.filter(
          (d: Department) =>
            (d as Department & { is_active?: boolean }).is_active !== false &&
            ["CS", "IT", "IS"].includes(d.department_code)
        )
      );
    }
  };

  const fetchCourses = async () => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("courses")
      .select("*")
      .order("course_name");
    if (!error && data) {
      setCourses(data.filter((c: CourseOption) => c.is_active !== false));
    }
  };

  const handleDownloadTemplate = async (filePath: string) => {
    setTemplateError(null);
    setDownloadingTemplate(true);
    try {
      const supabase = createClient();
      const url = await resolveFileAccessUrl(supabase, filePath, ATTACHMENT_BUCKET);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setTemplateError(
        err?.message || "Unable to open the blank form template. Please try again."
      );
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const onSubmit = async (values: SubmissionForm) => {
    setAttachmentError(null);

    const activeDocType = documentTypes.find((t) => t.id === values.document_type_id);
    if (activeDocType?.requires_attachment && selectedFiles.length === 0) {
      setAttachmentError(
        "Please attach the required form or supporting document(s) before submitting."
      );
      return;
    }

    if (selectedFiles.length > 0) {
      const fileValidationMessage = validateAttachmentFiles(selectedFiles);
      if (fileValidationMessage) {
        setAttachmentError(fileValidationMessage);
        return;
      }
    }

    setSubmitting(true);
    const uploadedPaths: string[] = [];
    try {
      const supabase = createClient();
      const uploaderId =
        profile?.id || (await supabase.auth.getUser()).data.user?.id || null;

      if (selectedFiles.length > 0 && !uploaderId) {
        throw new Error("Unable to verify your student session. Please sign in again.");
      }

      // Get the default workflow for this document type
      const { data: docType } = await supabase
        .from("document_types")
        .select("default_workflow_id")
        .eq("id", values.document_type_id)
        .single();

      if (!docType?.default_workflow_id) {
        throw new Error("No workflow configured for this document type");
      }

      // Get first workflow step
      const { data: firstStep } = await supabase
        .from("workflow_steps")
        .select("id")
        .eq("workflow_id", docType.default_workflow_id)
        .order("step_order")
        .limit(1)
        .single();

      // Generate tracking number and lookup token securely
      const trackingNo = generateTrackingNumber();
      const lookupToken = generatePublicLookupToken();
      const trimmedPurpose = values.purpose.trim();
      const trimmedAdditionalInfo = values.additional_info?.trim() || null;

      // Create document
      const { data: document, error: docError } = await supabase
        .from("documents")
        .insert({
          tracking_no: trackingNo,
          student_id: values.student_id,
          student_name: values.student_name,
          student_email: values.student_email,
          college: values.college,
          department_id: values.department_id,
          program: values.program,
          year_level: values.year_level,
          document_type_id: values.document_type_id,
          purpose: trimmedPurpose,
          additional_info: trimmedAdditionalInfo,
          current_status: "submitted",
          current_department_id: values.department_id,
          workflow_template_id: docType.default_workflow_id,
          current_step_id: firstStep?.id,
          public_lookup_token: lookupToken,
        })
        .select()
        .single();

      if (docError) throw docError;

      // Upload attachments and record metadata rows when present
      if (selectedFiles.length > 0) {
        const attachmentRows = [];
        for (const file of selectedFiles) {
          const storagePath = buildAttachmentStoragePath(document.id, file.name);
          const mimeType = resolveMimeType(file);
          const { error: uploadError } = await supabase.storage
            .from(ATTACHMENT_BUCKET)
            .upload(storagePath, file, { contentType: mimeType, upsert: false });

          if (uploadError) {
            throw new Error(
              `Failed to upload "${file.name}": ${uploadError.message || "Storage error"}`
            );
          }

          uploadedPaths.push(storagePath);
          attachmentRows.push({
            document_id: document.id,
            uploaded_by: uploaderId,
            uploader_role: "student" as const,
            category: "submission" as const,
            file_name: file.name,
            file_path: storagePath,
            file_size: file.size,
            mime_type: mimeType,
          });
        }

        const { error: attachInsertError } = await supabase
          .from("document_attachments")
          .insert(attachmentRows);

        if (attachInsertError) {
          throw new Error(
            attachInsertError.message || "Failed to record uploaded attachment metadata."
          );
        }
      }

      // Create initial log
      await supabase.from("document_logs").insert({
        document_id: document.id,
        action_taken: "submit",
        previous_status: null,
        new_status: "submitted",
        origin_department_id: null,
        destination_department_id: values.department_id,
        handled_by: uploaderId,
        internal_remarks: "Document submitted by student",
        public_remarks: `Submitted request: ${trimmedPurpose}`,
      });

      // Notify department chair
      const { data: chairs } = await supabase
        .from("profiles")
        .select("id")
        .eq("role", "department_chair")
        .eq("department_id", values.department_id)
        .eq("is_active", true);

      if (chairs?.length) {
        await supabase.from("notifications").insert(
          chairs.map((chair) => ({
            user_id: chair.id,
            document_id: document.id,
            title: "New Document Submitted",
            message: `A new ${documentTypes.find(dt => dt.id === values.document_type_id)?.type_name} request (${trackingNo}) has been submitted and assigned to your department.`,
          }))
        );
      }

      setSelectedFiles([]);
      setTrackingNumber(trackingNo);
      setSuccess(true);
    } catch (err: any) {
      if (uploadedPaths.length > 0) {
        const supabase = createClient();
        await supabase.storage.from(ATTACHMENT_BUCKET).remove(uploadedPaths).catch(() => {});
      }
      form.setError("purpose", { message: err.message || "Failed to submit request. Please try again." });
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusBadge = (status: string) => (
    <Badge className={cn(getStatusColor(status), "capitalize")}>
      {getStatusLabel(status)}
    </Badge>
  );

  return (
    <DashboardLayout>
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => router.back()}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-bold">New Academic Request</h1>
            <p className="text-muted-foreground">Submit a new academic document request for processing</p>
          </div>
        </div>

        <AlertDialog open={success} onOpenChange={setSuccess}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <div className="flex items-center gap-2 text-success mb-2">
                <CheckCircle className="h-6 w-6" />
                <AlertDialogTitle className="text-xl">Request Submitted Successfully!</AlertDialogTitle>
              </div>
              <AlertDialogDescription className="space-y-3 pt-2 text-foreground/90">
                <p>Your academic request has been received and entered into the routing queue.</p>
                <div className="p-3 bg-muted rounded-md font-mono text-center font-bold text-lg select-all border">
                  {trackingNumber}
                </div>
                <p className="text-sm text-muted-foreground">
                  Keep this tracking number handy. You can use it anytime on the tracking page to follow real-time progress.
                </p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2 sm:gap-0">
              <AlertDialogCancel onClick={() => { setSuccess(false); router.push("/student/requests"); }}>
                View All Requests
              </AlertDialogCancel>
              <AlertDialogAction onClick={() => router.push(`/track?tracking=${trackingNumber}`)}>
                Track Progress Now
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Card>
          <CardHeader>
            <CardTitle>Request Details</CardTitle>
            <CardDescription>Fill in the required information to submit your academic request.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              {/* Student Info Section */}
              <div className="space-y-4">
                <h3 className="text-lg font-medium flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Student Information
                </h3>
                <Separator />
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="student_id">Student ID *</Label>
                    <Input
                      id="student_id"
                      {...form.register("student_id")}
                      disabled
                      value={form.watch("student_id")}
                    />
                    <p className="text-xs text-muted-foreground">Your student ID (auto-filled)</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="student_name">Full Name *</Label>
                    <Input
                      id="student_name"
                      {...form.register("student_name")}
                      disabled
                      value={form.watch("student_name")}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="student_email">Institutional Email *</Label>
                    <Input
                      id="student_email"
                      type="email"
                      {...form.register("student_email")}
                      disabled
                      value={form.watch("student_email")}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="college">College *</Label>
                    <Input
                      id="college"
                      {...form.register("college")}
                      disabled
                      value={form.watch("college")}
                    />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="department_id">Department *</Label>
                    <Select
                      value={form.watch("department_id")}
                      onValueChange={(v) => {
                        form.setValue("department_id", v, { shouldValidate: true });
                        const deptCourses = courses.filter((c) => c.department_id === v);
                        if (deptCourses.length > 0) {
                          form.setValue("program", deptCourses[0].course_name, { shouldValidate: true });
                        } else {
                          form.setValue("program", "", { shouldValidate: true });
                        }
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select department" />
                      </SelectTrigger>
                      <SelectContent>
                        {departments.map((dept) => (
                          <SelectItem key={dept.id} value={dept.id}>
                            {dept.department_name} ({dept.department_code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {form.formState.errors.department_id && (
                      <p className="text-sm text-destructive">{form.formState.errors.department_id.message}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="program">Program/Course *</Label>
                    {(() => {
                      const selectedDeptId = form.watch("department_id");
                      const availableCourses = selectedDeptId
                        ? courses.filter((c) => c.department_id === selectedDeptId)
                        : [];
                      if (availableCourses.length > 0) {
                        return (
                          <Select
                            value={form.watch("program")}
                            onValueChange={(v) => form.setValue("program", v, { shouldValidate: true })}
                          >
                            <SelectTrigger id="program">
                              <SelectValue placeholder="Select program/course" />
                            </SelectTrigger>
                            <SelectContent>
                              {availableCourses.map((course) => (
                                <SelectItem key={course.id} value={course.course_name}>
                                  {course.course_name} ({course.course_code})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        );
                      }
                      return (
                        <Input
                          id="program"
                          placeholder="Select a department first or enter program"
                          {...form.register("program")}
                        />
                      );
                    })()}
                    {form.formState.errors.program && (
                      <p className="text-sm text-destructive">{form.formState.errors.program.message}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="year_level">Year Level *</Label>
                    <Select
                      value={form.watch("year_level").toString()}
                      onValueChange={(v) => form.setValue("year_level", parseInt(v))}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Select year" />
                      </SelectTrigger>
                      <SelectContent>
                        {[1,2,3,4,5,6].map((y) => (
                          <SelectItem key={y} value={y.toString()}>Year {y}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Document Details Section */}
              <div className="space-y-4">
                <h3 className="text-lg font-medium flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Document Details
                </h3>
                <Separator />
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="document_type_id">Document Category *</Label>
                    <Select
                      value={selectedDocTypeId}
                      onValueChange={(v) => {
                        form.setValue("document_type_id", v, { shouldValidate: true });
                        setAttachmentError(null);
                        setTemplateError(null);
                      }}
                    >
                      <SelectTrigger id="document_type_id">
                        <SelectValue placeholder="Select document type" />
                      </SelectTrigger>
                      <SelectContent>
                        {documentTypes.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-muted-foreground">
                            No document types available
                          </div>
                        ) : (
                          documentTypes.map((type) => (
                            <SelectItem key={type.id} value={type.id}>
                              {type.type_name}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    {form.formState.errors.document_type_id && (
                      <p className="text-sm text-destructive">{form.formState.errors.document_type_id.message}</p>
                    )}
                  </div>

                  {selectedDocType && (
                    <div
                      aria-live="polite"
                      className="w-full min-w-0 rounded-xl border border-primary/25 bg-primary/5 p-4 space-y-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <ClipboardList className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                          <h4 className="text-sm font-semibold text-foreground">
                            Requirements &amp; Blank Form
                          </h4>
                        </div>
                        <Badge
                          variant={selectedDocType.requires_attachment ? "warning" : "secondary"}
                          className="shrink-0"
                        >
                          {selectedDocType.requires_attachment
                            ? "Attachment Required"
                            : "Optional Attachment"}
                        </Badge>
                      </div>

                      {selectedDocType.description && (
                        <p className="text-sm leading-relaxed text-foreground/85 break-words">
                          {selectedDocType.description}
                        </p>
                      )}

                      <div className="space-y-2">
                        {(() => {
                          const reqItems = Array.isArray(selectedDocType.requirements)
                            ? selectedDocType.requirements.filter(
                                (item): item is string =>
                                  typeof item === "string" && item.trim().length > 0
                              )
                            : [];

                          if (reqItems.length === 0) {
                            return (
                              <p className="text-sm text-foreground/80">
                                No additional supporting documents required unless applicable.
                              </p>
                            );
                          }

                          return (
                            <ul className="space-y-1.5">
                              {reqItems.map((req, idx) => (
                                <li
                                  key={`${selectedDocType.id}-req-${idx}`}
                                  className="flex min-w-0 items-start gap-2 text-sm text-foreground/90"
                                >
                                  <CheckCircle2
                                    className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                                    aria-hidden="true"
                                  />
                                  <span className="min-w-0 flex-1 break-words">{req}</span>
                                </li>
                              ))}
                            </ul>
                          );
                        })()}
                      </div>

                      {selectedDocType.template_file_path && (
                        <div className="space-y-2 pt-1">
                          <div className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-background p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                <FileText className="h-4 w-4" aria-hidden="true" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p
                                  className="truncate text-sm font-medium text-foreground"
                                  title={selectedDocType.template_file_name || "Blank Form"}
                                >
                                  {selectedDocType.template_file_name || "Blank Form"}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  Download, complete, and attach with your submission
                                </p>
                              </div>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={downloadingTemplate}
                              onClick={() =>
                                void handleDownloadTemplate(selectedDocType.template_file_path!)
                              }
                              className="w-full shrink-0 sm:w-auto"
                            >
                              {downloadingTemplate ? (
                                <Loader2
                                  className="mr-1.5 h-3.5 w-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              Download Blank Form
                            </Button>
                          </div>

                          {templateError && (
                            <div
                              role="alert"
                              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                            >
                              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span className="min-w-0 break-words">{templateError}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="purpose">Purpose / Description *</Label>
                    <Textarea
                      id="purpose"
                      {...form.register("purpose")}
                      placeholder="Describe the purpose of your request in detail..."
                      rows={4}
                    />
                    {form.formState.errors.purpose && (
                      <p className="text-sm text-destructive">{form.formState.errors.purpose.message}</p>
                    )}
                    <p className="text-xs text-muted-foreground">Minimum 10 characters</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="additional_info">Additional Information</Label>
                    <Textarea
                      id="additional_info"
                      {...form.register("additional_info")}
                      placeholder="Any additional information or special circumstances..."
                      rows={3}
                    />
                  </div>

                  <FileUploadField
                    files={selectedFiles}
                    onChange={(nextFiles) => {
                      setSelectedFiles(nextFiles);
                      if (nextFiles.length > 0) {
                        setAttachmentError(null);
                      }
                    }}
                    required={Boolean(selectedDocType?.requires_attachment)}
                    label="Supporting Documents & Accomplished Form"
                    helperText={
                      selectedDocType?.requires_attachment
                        ? "Required for this document category. Attach your accomplished form and supporting files."
                        : "Optional: attach supporting documents if applicable to your request."
                    }
                    disabled={submitting}
                    error={attachmentError}
                  />
                </div>
              </div>

              {/* Submit */}
              <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.back()}
                  disabled={submitting}
                  className="w-full sm:w-auto"
                >
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Cancel
                </Button>
                <Button type="submit" className="w-full sm:flex-1" disabled={submitting}>
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <FileText className="h-4 w-4 mr-2" />
                      Submit Request
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Document Types Info */}
        <Card>
          <CardHeader>
            <CardTitle>Available Document Types</CardTitle>
            <CardDescription>Select the appropriate document type for your request.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {documentTypes.map((type) => (
                <div
                  key={type.id}
                  className="flex min-w-0 items-start gap-3 p-3 rounded-lg bg-muted/50 hover:bg-muted transition-colors"
                >
                  <FileText className="h-5 w-5 shrink-0 text-primary mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium break-words">{type.type_name}</p>
                      {type.requires_attachment && (
                        <Badge variant="outline" className="text-[11px]">
                          Form Required
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground break-words">{type.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
