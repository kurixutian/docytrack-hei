"use client";
import { useParams } from "next/navigation";
import { UserForm } from "@/components/admin/UserForm";
export default function EditUserPage() { return <UserForm userId={useParams().id as string} />; }
