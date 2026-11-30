"use client";
import { useParams } from "next/navigation";
import { DepartmentForm } from "@/components/admin/DepartmentForm";
export default function EditDepartmentPage() { return <DepartmentForm departmentId={useParams().id as string} />; }
