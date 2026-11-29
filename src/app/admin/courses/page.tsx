"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { DashboardLayout } from "@/components/DashboardLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { Plus, Search, Pencil, Trash2, GraduationCap } from "lucide-react";
import { toast } from "sonner";
import type { Database } from "@/types/database";

type Department = Database["public"]["Tables"]["departments"]["Row"];

interface Course {
  id: string;
  course_code: string;
  course_name: string;
  department_id: string;
  is_active: boolean;
  created_at: string;
}

export default function AdminCoursesPage() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [courseCode, setCourseCode] = useState("");
  const [courseName, setCourseName] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    const supabase = createClient();
    const [coursesRes, deptsRes] = await Promise.all([
      supabase.from("courses").select("*").order("course_name"),
      supabase.from("departments").select("*").order("department_name"),
    ]);

    if (coursesRes.data) setCourses(coursesRes.data);
    if (deptsRes.data) setDepartments(deptsRes.data);
    setLoading(false);
  };

  const openCreate = () => {
    setEditingCourse(null);
    setCourseCode("");
    setCourseName("");
    setDepartmentId(departments[0]?.id || "");
    setIsActive(true);
    setDialogOpen(true);
  };

  const openEdit = (course: Course) => {
    setEditingCourse(course);
    setCourseCode(course.course_code);
    setCourseName(course.course_name);
    setDepartmentId(course.department_id);
    setIsActive(course.is_active !== false);
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!courseCode.trim() || !courseName.trim() || !departmentId) {
      toast.error("Please fill in course code, course name, and department.");
      return;
    }

    const supabase = createClient();
    if (editingCourse) {
      const { error } = await supabase
        .from("courses")
        .update({
          course_code: courseCode.trim().toUpperCase(),
          course_name: courseName.trim(),
          department_id: departmentId,
          is_active: isActive,
        })
        .eq("id", editingCourse.id);

      if (error) {
        toast.error("Failed to update course");
      } else {
        toast.success("Course updated");
        setDialogOpen(false);
        fetchData();
      }
    } else {
      const { error } = await supabase.from("courses").insert({
        course_code: courseCode.trim().toUpperCase(),
        course_name: courseName.trim(),
        department_id: departmentId,
        is_active: isActive,
      });

      if (error) {
        toast.error("Failed to create course");
      } else {
        toast.success("Course created");
        setDialogOpen(false);
        fetchData();
      }
    }
  };

  const handleDelete = async (id: string) => {
    const supabase = createClient();
    const { error } = await supabase.from("courses").delete().eq("id", id);
    if (error) {
      toast.error("Failed to delete course");
    } else {
      toast.success("Course deleted");
      fetchData();
    }
  };

  const getDepartmentLabel = (deptId: string) => {
    const dept = departments.find((d) => d.id === deptId);
    return dept ? `${dept.department_name} (${dept.department_code})` : "Unassigned";
  };

  const filtered = courses.filter((c) => {
    const q = searchQuery.toLowerCase();
    return (
      c.course_name.toLowerCase().includes(q) ||
      c.course_code.toLowerCase().includes(q) ||
      getDepartmentLabel(c.department_id).toLowerCase().includes(q)
    );
  });

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
              <GraduationCap className="h-6 w-6 text-primary" />
              Courses & Programs
            </h1>
            <p className="text-muted-foreground text-sm">
              Create courses/programs and assign them to departments
            </p>
          </div>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Add Course
          </Button>
        </div>

        <Card>
          <CardContent className="pt-6 space-y-4">
            <div className="relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search courses or departments..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>

            {loading ? (
              <div className="flex justify-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Code</TableHead>
                      <TableHead>Course / Program Name</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                          No courses found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      filtered.map((course) => (
                        <TableRow key={course.id}>
                          <TableCell className="font-medium">{course.course_code}</TableCell>
                          <TableCell>{course.course_name}</TableCell>
                          <TableCell>{getDepartmentLabel(course.department_id)}</TableCell>
                          <TableCell>
                            <Badge variant={course.is_active !== false ? "default" : "secondary"}>
                              {course.is_active !== false ? "Active" : "Inactive"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right space-x-1">
                            <Button variant="ghost" size="icon" onClick={() => openEdit(course)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => handleDelete(course.id)}>
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-lg">
            <DialogHeader>
              <DialogTitle>{editingCourse ? "Edit Course" : "Create Course"}</DialogTitle>
              <DialogDescription>
                {editingCourse
                  ? "Update course details and its assigned department."
                  : "Add a new course/program and assign it to a department."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label htmlFor="course-code">Course Code *</Label>
                <Input
                  id="course-code"
                  placeholder="e.g., BSCS"
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="course-name">Course / Program Name *</Label>
                <Input
                  id="course-name"
                  placeholder="e.g., BS Computer Science"
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="course-department">Department *</Label>
                <Select value={departmentId} onValueChange={setDepartmentId}>
                  <SelectTrigger id="course-department">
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
              </div>
              <div className="flex items-center justify-between pt-2">
                <Label htmlFor="course-active">Active</Label>
                <Switch id="course-active" checked={isActive} onCheckedChange={setIsActive} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>
                {editingCourse ? "Save Changes" : "Create Course"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}
