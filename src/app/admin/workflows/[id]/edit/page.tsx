"use client";
import { useParams } from "next/navigation";
import { WorkflowForm } from "@/components/admin/WorkflowForm";
export default function EditWorkflowPage() { return <WorkflowForm workflowId={useParams().id as string} />; }
