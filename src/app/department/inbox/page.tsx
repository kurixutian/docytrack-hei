"use client";

import { useEffect, useState } from "react";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/context/AuthContext";
import { createClient } from "@/lib/supabase/client";
import { formatDate, formatRelativeTime, getStatusLabel, getStatusColor, cn } from "@/lib/utils";
import Link from "next/link";
import {
  FileText,
  Clock,
  CheckCircle,
  XCircle,
  Inbox,
  ArrowRight,
  Search,
  Filter,
  Eye,
  Loader2,
  AlertTriangle,
} from "lucide-react";

interface Document {
  id: string;
  tracking_no: string;
  student_id: string;
  student_name: string;
  student_email: string;
  college: string;
  department_id: string;
  program: string | null;
  year_level: number | null;
  document_type_id: string;
  current_status: string;
  current_department_id: string | null;
  current_handler_id: string | null;
  workflow_template_id: string;
  current_step_id: string | null;
  current_step?: { assigned_role: string; assigned_department_id: string | null } | null;
  submitted_at: string;
  updated_at: string;
  completed_at: string | null;
  document_types?: { type_name: string };
}

const statusTabs = [
  { value: "all", label: "All" },
  { value: "submitted", label: "Submitted" },
  { value: "received", label: "Received" },
  { value: "under_review", label: "Under Review" },
  { value: "endorsed", label: "Endorsed" },
  { value: "forwarded", label: "Forwarded" },
  { value: "returned", label: "Returned" },
];

export default function DepartmentInboxPage() {
  const { profile } = useAuth();
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("all");

  useEffect(() => {
    fetchDocuments();
  }, [profile?.id, profile?.department_id, activeTab]);

  const fetchDocuments = async () => {
    if (!profile?.department_id) return;
    const supabase = createClient();
    let query = supabase
      .from("documents")
      .select(`
        *,
        document_types ( type_name ),
        current_step:workflow_steps!documents_current_step_id_fkey ( assigned_role, assigned_department_id )
      `)
      .eq("current_department_id", profile.department_id)
      .order("updated_at", { ascending: false });

    if (activeTab !== "all") {
      query = query.eq("current_status", activeTab);
    }

    const { data, error } = await query;
    if (!error && data) {
      setDocuments((data as Document[]).filter((doc) =>
        doc.current_step?.assigned_role === "department_chair" &&
        (!doc.current_step.assigned_department_id || doc.current_step.assigned_department_id === profile.department_id)
      ));
    }
    setLoading(false);
  };

  const renderStatusBadge = (status: string) => (
    <Badge className={cn(getStatusColor(status), "capitalize")}>
      {getStatusLabel(status)}
    </Badge>
  );

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Department Inbox</h1>
            <p className="text-muted-foreground">Documents assigned to your department</p>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="grid w-full grid-cols-4">
            {statusTabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="all" className="mt-4">
            <Card>
              <CardContent className="pt-0">
                {loading ? (
                  <div className="flex justify-center py-8">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                  </div>
                ) : documents.length === 0 ? (
                  <div className="text-center py-12">
                    <Inbox className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
                    <h3 className="text-lg font-medium mb-2">No documents in inbox</h3>
                    <p className="text-muted-foreground">Documents assigned to your department will appear here.</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Tracking No.</TableHead>
                          <TableHead>Student</TableHead>
                          <TableHead>Document Type</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Submitted</TableHead>
                          <TableHead>Last Update</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {documents.map((doc) => (
                          <TableRow key={doc.id}>
                            <TableCell className="font-mono font-medium">{doc.tracking_no}</TableCell>
                            <TableCell>{doc.student_name} ({doc.student_id})</TableCell>
                            <TableCell>{doc.document_types?.type_name || doc.document_type_id}</TableCell>
                            <TableCell>{renderStatusBadge(doc.current_status)}</TableCell>
                            <TableCell>{formatDate(doc.submitted_at)}</TableCell>
                            <TableCell>{formatRelativeTime(doc.updated_at)}</TableCell>
                            <TableCell className="text-right">
                              <Button variant="ghost" size="sm" asChild>
                                <Link href={`/department/documents/${doc.id}`}>
                                  <Eye className="h-4 w-4" />
                                  <span className="sr-only">View details</span>
                                </Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {statusTabs.slice(1).map((tab) => (
            <TabsContent key={tab.value} value={tab.value} className="mt-4">
              <Card>
                <CardContent className="pt-0">
                  {loading ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    </div>
                  ) : documents.length === 0 ? (
                    <div className="text-center py-12">
                      <Inbox className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
                      <h3 className="text-lg font-medium mb-2">No {tab.label.toLowerCase()} documents</h3>
                      <p className="text-muted-foreground">Documents with this status will appear here.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Tracking No.</TableHead>
                            <TableHead>Student</TableHead>
                            <TableHead>Document Type</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Submitted</TableHead>
                            <TableHead>Last Update</TableHead>
                            <TableHead className="text-right">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {documents.map((doc) => (
                            <TableRow key={doc.id}>
                              <TableCell className="font-mono font-medium">{doc.tracking_no}</TableCell>
                              <TableCell>{doc.student_name} ({doc.student_id})</TableCell>
                              <TableCell>{doc.document_types?.type_name || doc.document_type_id}</TableCell>
                              <TableCell>{renderStatusBadge(doc.current_status)}</TableCell>
                              <TableCell>{formatDate(doc.submitted_at)}</TableCell>
                              <TableCell>{formatRelativeTime(doc.updated_at)}</TableCell>
                              <TableCell className="text-right">
                                <Button variant="ghost" size="sm" asChild>
                                  <Link href={`/department/documents/${doc.id}`}>
                                    <Eye className="h-4 w-4" />
                                    <span className="sr-only">View details</span>
                                  </Link>
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </DashboardLayout>
  );
}
