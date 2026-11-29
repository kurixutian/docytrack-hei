"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  LayoutDashboard,
  FileText,
  GitBranch,
  Inbox,
  Users,
  Settings,
  BarChart3,
  FileCheck,
  Archive,
  LogOut,
  User,
  Bell,
  ChevronLeft,
  ChevronRight,
  Menu,
  GraduationCap,
  Building2,
  Shield,
  Search,
  Landmark,
} from "lucide-react";

const navigation = {
  student: [
    { href: "/student/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/student/requests", label: "My Requests", icon: FileText },
    { href: "/student/requests/new", label: "New Request", icon: FileCheck },
    { href: "/notifications", label: "Notifications", icon: Bell },
    { href: "/profile", label: "Profile", icon: User },
  ],
  department_chair: [
    { href: "/department/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/department/inbox", label: "Inbox", icon: Inbox },
    { href: "/department/documents", label: "All Documents", icon: FileText },
    { href: "/notifications", label: "Notifications", icon: Bell },
    { href: "/profile", label: "Profile", icon: User },
  ],
  college_dean: [
    { href: "/dean/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/dean/inbox", label: "Inbox", icon: Inbox },
    { href: "/dean/documents", label: "All Documents", icon: FileText },
    { href: "/notifications", label: "Notifications", icon: Bell },
    { href: "/profile", label: "Profile", icon: User },
  ],
  university_registrar: [
    { href: "/registrar/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/registrar/inbox", label: "Inbox", icon: Inbox },
    { href: "/registrar/documents", label: "All Documents", icon: FileText },
    { href: "/registrar/archive", label: "Archive", icon: Archive },
    { href: "/notifications", label: "Notifications", icon: Bell },
    { href: "/profile", label: "Profile", icon: User },
  ],
  system_admin: [
    { href: "/admin/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/admin/users", label: "User Management", icon: Users },
    { href: "/admin/departments", label: "Departments", icon: Building2 },
    { href: "/admin/courses", label: "Courses", icon: GraduationCap },
    { href: "/admin/document-types", label: "Document Types", icon: FileText },
    { href: "/admin/workflows", label: "Workflows", icon: GitBranch },
    { href: "/admin/audit-logs", label: "Audit Logs", icon: Search },
    { href: "/admin/settings", label: "Settings", icon: Settings },
    { href: "/profile", label: "Profile", icon: User },
  ],
};

const roleLabels: Record<string, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  student: { label: "Student", icon: GraduationCap },
  department_chair: { label: "Department Chairperson", icon: Building2 },
  college_dean: { label: "College Dean", icon: GraduationCap },
  university_registrar: { label: "University Registrar", icon: Shield },
  system_admin: { label: "System Administrator", icon: Settings },
};

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { profile, signOut, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);

  const navItems = profile ? navigation[profile.role as keyof typeof navigation] || [] : [];
  const roleInfo = profile ? roleLabels[profile.role] : { label: "User", icon: User };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("sidebar-collapsed");
      if (saved !== null) setCollapsed(JSON.parse(saved));
    }
  }, []);

  useEffect(() => {
    localStorage.setItem("sidebar-collapsed", JSON.stringify(collapsed));
  }, [collapsed]);

  useEffect(() => {
    if (!loading && !profile) router.replace("/");
  }, [loading, profile, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!profile) return null;

  const RoleIcon = roleInfo.icon;

  return (
    <div className="min-h-screen bg-background">
      {/* Mobile sidebar overlay */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-black/50 lg:hidden transition-opacity",
          sidebarOpen ? "opacity-100" : "opacity-0 pointer-events-none"
        )}
        onClick={() => setSidebarOpen(false)}
      />

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 border-r border-white/15 bg-[#0F295C]/75 backdrop-blur-xl text-white transition-all duration-300",
          collapsed ? "w-16" : "w-64",
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className="flex h-full flex-col">
          {/* Logo */}
          <div className={cn("flex h-16 items-center justify-between border-b border-white/10 px-4", collapsed && "justify-center")}>
            <Link href={navItems[0]?.href || "/"} className="flex items-center gap-2" style={{ display: collapsed ? "none" : "flex" }}>
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 text-[#F5C542]"><Landmark className="h-5 w-5" /></span>
              <span className="text-lg font-semibold tracking-tight text-white">DocuTrack <span className="font-normal text-white/60">HEI</span></span>
            </Link>
            <Link href={navItems[0]?.href || "/"} className="flex items-center justify-center" style={{ display: collapsed ? "flex" : "none" }}>
              <Landmark className="h-6 w-6 text-[#F5C542]" />
            </Link>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                if (typeof window !== "undefined" && window.innerWidth < 1024) {
                  setSidebarOpen(false);
                } else {
                  setCollapsed(!collapsed);
                }
              }}
              className="flex items-center justify-center"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </Button>
          </div>

          {/* Navigation */}
          <ScrollArea className="flex-1 py-4">
            <nav className="px-2 space-y-1" aria-label="Main navigation">
              {navItems.map((item) => {
                const hasMoreSpecificMatch = navItems.some(
                  (other) =>
                    other.href !== item.href &&
                    other.href.startsWith(item.href + "/") &&
                    (pathname === other.href || pathname.startsWith(other.href + "/"))
                );
                const isActive =
                  !hasMoreSpecificMatch &&
                  (pathname === item.href || pathname.startsWith(item.href + "/"));
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors",
                      isActive
                        ? "bg-[#EAF0FB] text-[#0F295C]"
                        : "text-white/65 hover:bg-white/10 hover:text-white",
                      collapsed && "justify-center"
                    )}
                    title={collapsed ? item.label : undefined}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <Icon className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                    {!collapsed && <span>{item.label}</span>}
                  </Link>
                );
              })}
            </nav>
          </ScrollArea>

          {/* User Info & Footer */}
          <div className="border-t border-white/10 p-4">
            <Link
              href="/profile"
              onClick={() => setSidebarOpen(false)}
              className={cn("flex items-center gap-3 rounded-lg p-1 -m-1 transition-colors hover:bg-white/10", collapsed && "justify-center")}
            >
              <Avatar className="h-8 w-8">
                  <AvatarFallback className="bg-white/15 text-white font-semibold text-xs">
                  {profile.full_name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .toUpperCase()
                    .slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              {!collapsed && (
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate text-white">{profile.full_name}</p>
                  <p className="text-xs text-white/55 capitalize">{roleInfo.label}</p>
                </div>
              )}
            </Link>
            <Button
              variant="ghost"
              onClick={() => setSignOutOpen(true)}
              className={cn("mt-2 w-full justify-start text-white/70 hover:bg-white/10 hover:text-white", collapsed && "justify-center")}
              title={collapsed ? "Sign Out" : undefined}
            >
              <LogOut className="h-4 w-4 mr-2" aria-hidden="true" />
              {!collapsed && <span>Sign Out</span>}
            </Button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className={cn("lg:pl-64 transition-all duration-300", collapsed && "lg:pl-16")}>
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 border-b border-border/60 bg-background/70 backdrop-blur-xl supports-[backdrop-filter]:bg-background/70">
          <div className="flex h-full items-center justify-between px-4 lg:px-6">
            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
              <h1 className="hidden text-lg font-semibold tracking-tight text-[#0F295C] sm:block">
                {navItems.find((item) => pathname === item.href || pathname.startsWith(item.href + "/"))?.label || "Dashboard"}
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="icon" asChild>
                <Link href="/notifications">
                  <Bell className="h-5 w-5" />
                </Link>
              </Button>
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="p-4 lg:p-8">{children}</main>
      </div>

      <Dialog open={signOutOpen} onOpenChange={setSignOutOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-lg">
          <DialogHeader>
            <DialogTitle>Sign out</DialogTitle>
            <DialogDescription>
              Are you sure you want to sign out of your account?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setSignOutOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setSignOutOpen(false);
                await signOut();
                setSidebarOpen(false);
                router.replace("/");
                router.refresh();
              }}
            >
              Sign Out
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
