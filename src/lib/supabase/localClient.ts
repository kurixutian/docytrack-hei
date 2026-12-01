import { generateInitialMockData, MockDB } from "./mockData";
import { normalizeAllowedActions } from "../attachments";
import {
  putLocalFile,
  createLocalFileUrl,
  getLocalFileBlob,
  removeLocalFiles,
} from "./localFileStore";

const STORAGE_KEY = "docytrack_local_db_v1";
const SESSION_KEY = "docytrack_local_session";
const DEMO_PASSWORD = "demo123456";

// Helper to get DB safely in browser or SSR
function getLocalDB(): MockDB {
  if (typeof window === "undefined") {
    return generateInitialMockData();
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = generateInitialMockData();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    const parsed = JSON.parse(raw);
    const defaults = generateInitialMockData();
    let updated = false;

    for (const key of Object.keys(defaults) as (keyof MockDB)[]) {
      if (!Array.isArray(parsed[key])) {
        parsed[key] = defaults[key];
        updated = true;
      }
    }

    // Backfill new document_types fields (requirements, requires_attachment, template_file_name, template_file_path)
    if (Array.isArray(parsed.document_types)) {
      for (const dt of parsed.document_types) {
        const match = defaults.document_types.find(
          (d) =>
            d.id === dt.id ||
            (typeof d.type_name === "string" &&
              typeof dt.type_name === "string" &&
              d.type_name.toLowerCase() === dt.type_name.toLowerCase())
        );

        if (!Array.isArray(dt.requirements)) {
          dt.requirements = match ? match.requirements : [];
          updated = true;
        }
        if (typeof dt.requires_attachment !== "boolean") {
          dt.requires_attachment = match ? Boolean(match.requires_attachment) : false;
          updated = true;
        }
        if (dt.template_file_name === undefined) {
          dt.template_file_name = match ? match.template_file_name : null;
          updated = true;
        }
        if (dt.template_file_path === undefined) {
          dt.template_file_path = match ? match.template_file_path : null;
          updated = true;
        }
      }
    }

    // Backfill request_additional_info on existing workflow_steps 4 and 7
    if (Array.isArray(parsed.workflow_steps)) {
      for (const step of parsed.workflow_steps) {
        const stepName = String(step.step_name || "").toLowerCase();
        const originalActions = normalizeAllowedActions(step.allowed_actions);
        if (step.assigned_role === "department_chair" && step.assigned_department_id !== null) {
          step.assigned_department_id = null;
          updated = true;
        }
        if (step.assigned_role === "department_chair" && stepName === "received by department") {
          const actions = originalActions.filter((action) => action !== "start_review");
          if (actions.length !== originalActions.length) {
            step.allowed_actions = actions;
            updated = true;
          }
        } else if (step.assigned_role === "department_chair" && stepName === "under review") {
          if (!originalActions.includes("start_review")) {
            step.allowed_actions = ["start_review", ...originalActions];
            updated = true;
          }
        } else if (step.assigned_role === "college_dean" && stepName === "received by college dean") {
          const actions = originalActions.filter((action) => action !== "start_review");
          if (actions.length !== originalActions.length) {
            step.allowed_actions = actions;
            updated = true;
          }
        } else if (step.assigned_role === "college_dean" && stepName === "dean action taken") {
          const actions = [...originalActions];
          let changed = false;
          for (const action of ["start_review", "approve", "reject", "request_additional_info"]) {
            if (!actions.includes(action)) {
              actions.push(action);
              changed = true;
            }
          }
          if (changed) {
            step.allowed_actions = actions;
            updated = true;
          }
        }

        if ((step.step_order === 4 || step.step_order === 7) && step.allowed_actions) {
          const actions = normalizeAllowedActions(step.allowed_actions);
          let stepChanged = false;
          if (!actions.includes("request_additional_info")) {
            actions.push("request_additional_info");
            stepChanged = true;
          }
          if (step.step_order === 7 && !actions.includes("return")) {
            actions.push("return");
            stepChanged = true;
          }
          if (stepChanged) {
            step.allowed_actions = actions;
            updated = true;
          }
        }
      }
    }

    // Repair local requests left on a Chair-only endorsement checkpoint by the
    // previous routing behavior so the Dean can continue the review.
    if (Array.isArray(parsed.documents) && Array.isArray(parsed.workflow_steps)) {
      for (const doc of parsed.documents) {
        const currentStep = parsed.workflow_steps.find((step: any) => step.id === doc.current_step_id);
        if (doc.current_status === "returned") {
          if (["college_dean", "university_registrar"].includes(currentStep?.assigned_role)) {
            const previousRole = currentStep.assigned_role === "university_registrar" ? "college_dean" : "department_chair";
            const receivingStep = parsed.workflow_steps
              .filter((step: any) =>
                step.workflow_id === doc.workflow_template_id &&
                step.step_order < currentStep.step_order &&
                step.assigned_role === previousRole &&
                normalizeAllowedActions(step.allowed_actions).includes("receive")
              )
              .sort((a: any, b: any) => b.step_order - a.step_order)[0];
            if (receivingStep) {
              doc.current_step_id = receivingStep.id;
              doc.current_department_id = doc.department_id;
              updated = true;
            }
          } else if (currentStep?.assigned_role === "department_chair" && doc.current_department_id !== null) {
            // Legacy Chair returns are returns to the student, not to the Chair inbox.
            doc.current_department_id = null;
            updated = true;
          }
        }

        if (
          doc.current_status !== "returned" &&
          currentStep?.assigned_role === "department_chair" &&
          doc.department_id &&
          doc.current_department_id !== doc.department_id
        ) {
          doc.current_department_id = doc.department_id;
          updated = true;
        }

        if (doc.current_status !== "endorsed" || !doc.current_step_id) continue;
        if (
          !currentStep ||
          currentStep.assigned_role !== "department_chair" ||
          !String(currentStep.step_name || "").toLowerCase().includes("endorsed")
        ) continue;
        const deanStep = parsed.workflow_steps
          .filter((step: any) => step.workflow_id === doc.workflow_template_id && step.step_order > currentStep.step_order && step.assigned_role === "college_dean")
          .sort((a: any, b: any) => a.step_order - b.step_order)[0];
        if (deanStep) {
          doc.current_step_id = deanStep.id;
          updated = true;
        }
      }

      // Mark old approvals as completed and route those requests to the Registrar.
      for (const doc of parsed.documents) {
        if (doc.current_status !== "approved" || !doc.current_step_id) continue;
        const currentStep = parsed.workflow_steps.find((step: any) => step.id === doc.current_step_id);
        if (currentStep?.assigned_role !== "college_dean") continue;
        const registrarStep = parsed.workflow_steps
          .filter((step: any) => step.workflow_id === doc.workflow_template_id && step.step_order > currentStep.step_order && step.assigned_role === "university_registrar")
          .sort((a: any, b: any) => a.step_order - b.step_order)[0];
        if (registrarStep) {
          doc.current_step_id = registrarStep.id;
          updated = true;
        }
      }
    }

    // Keep the built-in demo accounts and their sample requests centered on BSIT.
    const demoStudent = parsed.profiles.find((profile: any) => profile.email === "student@demo.edu");
    if (demoStudent && (demoStudent.program === "BS Computer Science" || demoStudent.department_id === "dept-cs-001")) {
      demoStudent.program = "BS Information Technology";
      demoStudent.department_id = "dept-it-002";
      updated = true;
    }
    const demoChair = parsed.profiles.find((profile: any) => profile.email === "chair@demo.edu");
    if (demoChair?.department_id === "dept-cs-001") {
      demoChair.department_id = "dept-it-002";
      updated = true;
    }
    const demoDocumentIds = new Set(["doc-001", "doc-002", "doc-003", "doc-004", "doc-005"]);
    for (const doc of parsed.documents) {
      if (!demoDocumentIds.has(doc.id)) continue;
      if (doc.department_id === "dept-cs-001" || doc.program === "BS Computer Science") {
        doc.department_id = "dept-it-002";
        doc.program = "BS Information Technology";
        updated = true;
      }
      if (doc.current_department_id === "dept-cs-001") {
        doc.current_department_id = "dept-it-002";
        updated = true;
      }
      const purpose = String(doc.purpose || "").replace("CS 305", "IT 305").replace("CS 204", "IT 204").replace("BSCS", "BSIT").replace("CS laboratory", "IT laboratory");
      const additionalInfo = String(doc.additional_info || "").replace("CS3A", "IT3A");
      if (purpose !== doc.purpose || additionalInfo !== doc.additional_info) {
        doc.purpose = purpose;
        doc.additional_info = additionalInfo;
        updated = true;
      }
    }
    for (const log of parsed.document_logs) {
      if (!demoDocumentIds.has(log.document_id)) continue;
      for (const field of ["origin_department_id", "destination_department_id"]) {
        if (log[field] === "dept-cs-001") {
          log[field] = "dept-it-002";
          updated = true;
        }
      }
    }

    // Migrate the old demo student ID to the 00-0000 format
    for (const row of [...(parsed.profiles || []), ...(parsed.documents || [])]) {
      if (row.student_id === "2021-00123") {
        row.student_id = "21-0123";
        updated = true;
      }
    }

    // Older local-mode document rows may predate submitted_at. Preserve the
    // closest available timestamp so tracking can show when each request was
    // created instead of rendering an empty date.
    for (const row of parsed.documents || []) {
      if (!row.submitted_at) {
        row.submitted_at = row.created_at || row.updated_at || new Date().toISOString();
        updated = true;
      }
    }

    if (updated) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
    }
    return parsed;
  } catch (err) {
    console.error("Error reading local DB, resetting to defaults:", err);
    const initial = generateInitialMockData();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
    } catch (_) {}
    return initial;
  }
}

function saveLocalDB(db: MockDB) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    console.error("Error saving to localStorage:", err);
  }
}

function getStoredSession() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function setStoredSession(session: any | null) {
  if (typeof window === "undefined") return;
  try {
    if (session) {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      // Also set cookie in browser so Next.js middleware knows the user is logged in
      if (typeof document !== "undefined") {
        document.cookie = `${SESSION_KEY}=${encodeURIComponent(
          JSON.stringify({
            user: session.user,
            profile: session.profile,
          })
        )}; path=/; max-age=604800; SameSite=Lax`;
      }
    } else {
      window.localStorage.removeItem(SESSION_KEY);
      if (typeof document !== "undefined") {
        document.cookie = `${SESSION_KEY}=; path=/; max-age=0; SameSite=Lax`;
      }
    }
  } catch (err) {
    console.error("Error setting session storage/cookie:", err);
  }
}

type AuthCallback = (event: string, session: any) => void;
const authListeners: Set<AuthCallback> = new Set();

function notifyAuthListeners(event: string, session: any) {
  authListeners.forEach((cb) => {
    try {
      cb(event, session);
    } catch (err) {
      console.error("Error in auth listener:", err);
    }
  });
}

class LocalQueryBuilder {
  private tableName: keyof MockDB;
  private selectCols: string = "*";
  private filters: ((row: any) => boolean)[] = [];
  private sorts: { col: string; ascending: boolean }[] = [];
  private limitCount: number | null = null;
  private rangeBounds: { from: number; to: number } | null = null;
  private isSingleRow = false;
  private pendingInsert: any = null;
  private pendingUpdate: any = null;
  private pendingUpsert: any = null;
  private isDelete = false;

  constructor(tableName: keyof MockDB) {
    this.tableName = tableName;
  }

  select(cols: string = "*") {
    this.selectCols = cols;
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push((row) => (val === null ? row[col] == null : row[col] === val));
    return this;
  }

  neq(col: string, val: any) {
    this.filters.push((row) => row[col] !== val);
    return this;
  }

  in(col: string, vals: any[]) {
    this.filters.push((row) => Array.isArray(vals) && vals.includes(row[col]));
    return this;
  }

  like(col: string, pattern: string) {
    const regex = new RegExp(pattern.replace(/%/g, ".*"), "i");
    this.filters.push((row) => regex.test(String(row[col] || "")));
    return this;
  }

  ilike(col: string, pattern: string) {
    return this.like(col, pattern);
  }

  order(col: string, options: { ascending?: boolean } = {}) {
    this.sorts.push({ col, ascending: options.ascending !== false });
    return this;
  }

  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  range(from: number, to: number) {
    this.rangeBounds = { from, to };
    return this;
  }

  single() {
    this.isSingleRow = true;
    return this;
  }

  insert(data: any) {
    this.pendingInsert = data;
    return this;
  }

  update(data: any) {
    this.pendingUpdate = data;
    return this;
  }

  upsert(data: any, _options?: any) {
    this.pendingUpsert = data;
    return this;
  }

  delete() {
    this.isDelete = true;
    return this;
  }

  private expandRow(table: keyof MockDB, row: any, db: MockDB) {
    if (!row) return row;
    const item = { ...row };

    if (table === "documents") {
      if (item.document_type_id) {
        item.document_types = db.document_types.find((dt) => dt.id === item.document_type_id) || null;
      }
      if (item.department_id) {
        item.departments = db.departments.find((d) => d.id === item.department_id) || null;
      }
      if (item.current_department_id) {
        item.current_department = db.departments.find((d) => d.id === item.current_department_id) || null;
      }
      if (item.current_handler_id) {
        item.current_handler = db.profiles.find((p) => p.id === item.current_handler_id) || null;
      }
      if (item.current_step_id) {
        item.current_step = db.workflow_steps.find((step) => step.id === item.current_step_id) || null;
      }
    } else if (table === "document_logs") {
      if (item.handled_by) {
        item.handled_by_profile = db.profiles.find((p) => p.id === item.handled_by) || null;
      }
      if (item.origin_department_id) {
        item.origin_department = db.departments.find((d) => d.id === item.origin_department_id) || null;
      }
      if (item.destination_department_id) {
        item.destination_department = db.departments.find((d) => d.id === item.destination_department_id) || null;
      }
      if (item.document_id) {
        item.documents = db.documents.find((doc) => doc.id === item.document_id) || null;
      }
    } else if (table === "document_attachments") {
      item.uploaded_by_profile = db.profiles.find((p) => p.id === item.uploaded_by) || null;
    } else if (table === "notifications") {
      if (item.document_id) {
        item.documents = db.documents.find((doc) => doc.id === item.document_id) || null;
      }
    } else if (table === "profiles") {
      if (item.department_id) {
        item.departments = db.departments.find((d) => d.id === item.department_id) || null;
      }
    } else if (table === "document_types") {
      if (item.default_workflow_id) {
        item.workflow_templates = db.workflow_templates.find((w) => w.id === item.default_workflow_id) || null;
      }
    } else if (table === "workflow_templates") {
      if (item.document_type_id) {
        item.document_types = db.document_types.find((dt) => dt.id === item.document_type_id) || null;
      }
      item.workflow_steps = db.workflow_steps
        .filter((s) => s.workflow_id === item.id)
        .sort((a, b) => a.step_order - b.step_order);
    }

    return item;
  }

  async then(resolve: (value: { data: any; error: any; count?: number }) => void, _reject?: any) {
    const db = getLocalDB();
    const rows = (db[this.tableName] as any[]) || [];
    let modified = false;

    // Handle INSERT
    if (this.pendingInsert) {
      const items = Array.isArray(this.pendingInsert) ? this.pendingInsert : [this.pendingInsert];
      const inserted: any[] = [];

      for (const rawItem of items) {
        const newItem = {
          id: rawItem.id || `loc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          created_at: rawItem.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...(this.tableName === "documents" ? { submitted_at: rawItem.submitted_at || new Date().toISOString() } : {}),
          ...rawItem,
        };
        rows.push(newItem);
        inserted.push(this.expandRow(this.tableName, newItem, db));
      }
      db[this.tableName] = rows;
      saveLocalDB(db);

      const res = this.isSingleRow ? (inserted[0] || null) : (Array.isArray(this.pendingInsert) ? inserted : inserted[0]);
      resolve({ data: res, error: null, count: inserted.length });
      return;
    }

    // Handle UPSERT
    if (this.pendingUpsert) {
      const items = Array.isArray(this.pendingUpsert) ? this.pendingUpsert : [this.pendingUpsert];
      const upserted: any[] = [];

      for (const item of items) {
        const idx = rows.findIndex(
          (r) =>
            (item.id && r.id === item.id) ||
            (item.setting_key && r.setting_key === item.setting_key) ||
            (item.department_code && r.department_code === item.department_code)
        );
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...item, updated_at: new Date().toISOString() };
          upserted.push(this.expandRow(this.tableName, rows[idx], db));
        } else {
          const newItem = {
            id: item.id || `loc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
            created_at: new Date().toISOString(),
            ...item,
          };
          rows.push(newItem);
          upserted.push(this.expandRow(this.tableName, newItem, db));
        }
      }
      db[this.tableName] = rows;
      saveLocalDB(db);

      resolve({ data: Array.isArray(this.pendingUpsert) ? upserted : upserted[0], error: null });
      return;
    }

    // Handle UPDATE
    if (this.pendingUpdate) {
      const updated: any[] = [];
      for (let i = 0; i < rows.length; i++) {
        if (this.filters.every((f) => f(rows[i]))) {
          rows[i] = {
            ...rows[i],
            ...this.pendingUpdate,
            updated_at: new Date().toISOString(),
          };
          updated.push(this.expandRow(this.tableName, rows[i], db));
          modified = true;
        }
      }
      if (modified) {
        db[this.tableName] = rows;
        saveLocalDB(db);
      }
      resolve({ data: this.isSingleRow ? (updated[0] || null) : updated, error: null });
      return;
    }

    // Handle DELETE
    if (this.isDelete) {
      if (this.filters.length === 0) {
        resolve({ data: null, error: { message: "Delete requires a filter" } });
        return;
      }
      const remaining = rows.filter((r) => !this.filters.every((f) => f(r)));
      db[this.tableName] = remaining;
      saveLocalDB(db);
      resolve({ data: null, error: null });
      return;
    }

    // SELECT QUERY
    let result = rows.filter((r) => this.filters.every((f) => f(r)));

    // Sorts
    if (this.sorts.length > 0) {
      result.sort((a, b) => {
        for (const { col, ascending } of this.sorts) {
          const va = a[col] ?? "";
          const vb = b[col] ?? "";
          if (va < vb) return ascending ? -1 : 1;
          if (va > vb) return ascending ? 1 : -1;
        }
        return 0;
      });
    }

    // Range / Limit
    if (this.rangeBounds) {
      result = result.slice(this.rangeBounds.from, this.rangeBounds.to + 1);
    } else if (this.limitCount !== null) {
      result = result.slice(0, this.limitCount);
    }

    // Expand joins
    const expanded = result.map((r) => this.expandRow(this.tableName, r, db));

    if (this.isSingleRow) {
      if (expanded.length === 0) {
        resolve({ data: null, error: { message: "Row not found", code: "PGRST116" }, count: 0 });
      } else {
        resolve({ data: expanded[0], error: null, count: 1 });
      }
    } else {
      resolve({ data: expanded, error: null, count: expanded.length });
    }
  }
}

export function createLocalClient() {
  return {
    auth: {
      async signInWithPassword({ email, password }: { email: string; password?: string }) {
        // shortcut: one shared demo password, session cookie is still unsigned, use Supabase for real auth
        if (password !== DEMO_PASSWORD) {
          return { data: null, error: { message: "Invalid login credentials." } };
        }
        const db = getLocalDB();
        const normalized = (email || "").trim().toLowerCase();
        const profile = db.profiles.find((p) => p.email.toLowerCase() === normalized);

        if (!profile) {
          return { data: null, error: { message: "Invalid login credentials. User not found in demo database." } };
        }

        const user = {
          id: profile.id,
          email: profile.email,
          user_metadata: { full_name: profile.full_name },
          app_metadata: { role: profile.role },
          aud: "authenticated",
          created_at: profile.created_at,
        };

        const session = {
          access_token: `local-token-${profile.id}`,
          token_type: "bearer",
          expires_in: 604800,
          refresh_token: `local-refresh-${profile.id}`,
          user,
          profile,
        };

        setStoredSession(session);
        notifyAuthListeners("SIGNED_IN", session);
        return { data: { user, session }, error: null };
      },

      async signOut() {
        setStoredSession(null);
        notifyAuthListeners("SIGNED_OUT", null);
        return { error: null };
      },

      async getSession() {
        const session = getStoredSession();
        return { data: { session }, error: null };
      },

      async getUser() {
        const session = getStoredSession();
        return { data: { user: session?.user || null }, error: null };
      },

      onAuthStateChange(callback: AuthCallback) {
        authListeners.add(callback);
        // Call immediately with existing session
        const session = getStoredSession();
        setTimeout(() => {
          callback("INITIAL_SESSION", session);
        }, 0);

        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authListeners.delete(callback);
              },
            },
          },
        };
      },

      async resetPasswordForEmail(_email: string, _options?: any) {
        return { data: {}, error: null };
      },
    },

    from(tableName: keyof MockDB) {
      return new LocalQueryBuilder(tableName);
    },

    async rpc(funcName: string, params: any) {
      if (funcName === "transition_document") {
        const db = getLocalDB();
        const session = getStoredSession();
        const {
          p_document_id,
          p_action,
          p_user_id,
          p_internal_remarks,
          p_public_remarks,
          p_destination_department_id,
        } = params;
        const effectiveUserId = p_user_id || session?.user?.id;

        if (!effectiveUserId) {
          return { data: null, error: { message: "Unauthorized: User authentication required" } };
        }

        const doc = db.documents.find((d) => d.id === p_document_id);
        if (!doc) {
          return { data: null, error: { message: "Document not found" } };
        }

        const statusMap: Record<string, string> = {
          receive: "received",
          start_review: "under_review",
          endorse: "endorsed",
          forward: "forwarded",
          return: "returned",
          request_additional_info: "additional_info_requested",
          approve: "approved",
          reject: "rejected",
          release: "released",
          archive: "archived",
        };

        const newStatus = statusMap[p_action];
        if (!newStatus) {
          return { data: null, error: { message: "Invalid action" } };
        }

        // Find workflow steps
        const steps = db.workflow_steps
          .filter((s) => s.workflow_id === doc.workflow_template_id)
          .sort((a, b) => a.step_order - b.step_order);

        const currentStep = steps.find((s) => s.id === doc.current_step_id);
        const actingProfile = db.profiles.find((profile) => profile.id === effectiveUserId);
        if (
          actingProfile?.role !== "system_admin" &&
          currentStep?.assigned_role &&
          currentStep.assigned_role !== actingProfile?.role
        ) {
          return { data: null, error: { message: "This document is assigned to another office" } };
        }

        // Validate allowed actions when currentStep.allowed_actions is set
        if (currentStep?.allowed_actions != null) {
          const allowedActions = normalizeAllowedActions(currentStep.allowed_actions);
          if (allowedActions.length > 0 && !allowedActions.includes(p_action)) {
            return { data: null, error: { message: "Action not allowed at current workflow step" } };
          }
        }

        // Require remarks for return, reject, and request_additional_info
        const internalTrimmed = typeof p_internal_remarks === "string" ? p_internal_remarks.trim() : "";
        const publicTrimmed = typeof p_public_remarks === "string" ? p_public_remarks.trim() : "";

        if (
          ["return", "reject", "request_additional_info"].includes(p_action) &&
          !internalTrimmed &&
          !publicTrimmed
        ) {
          return { data: null, error: { message: "Remarks are required for this action" } };
        }

        if (p_action === "start_review" && doc.current_status !== "received") {
          return { data: null, error: { message: "Receive the document before starting review" } };
        }
        if (p_action === "endorse" && doc.current_status !== "under_review") {
          return { data: null, error: { message: "Start review before endorsing the document" } };
        }
        if (p_action === "approve" && actingProfile?.role === "college_dean" && doc.current_status !== "under_review") {
          return { data: null, error: { message: "Start review before approving the document" } };
        }

        if (["endorse", "approve", "forward"].includes(p_action)) {
          const hasSignedPdf = (db.document_attachments || []).some((attachment) =>
            attachment.document_id === doc.id &&
            attachment.uploaded_by === effectiveUserId &&
            attachment.category === "review" &&
            attachment.mime_type === "application/pdf" &&
            attachment.file_name.toLowerCase().endsWith(".pdf")
          );
          if (!hasSignedPdf) {
            return { data: null, error: { message: "Upload your signed PDF as an Office Reviewed Copy before forwarding this document" } };
          }
        }

        const returnToStudent = p_action === "return" && currentStep?.assigned_role === "department_chair";
        const preserveStep = ["request_additional_info", "start_review", "reject", "archive"].includes(p_action) || returnToStudent;
        const currentOrder = currentStep?.step_order || 0;
        let nextStep = preserveStep ? null : p_action === "return"
          ? steps
              .filter((step) => step.step_order < currentOrder && step.assigned_role === (currentStep?.assigned_role === "university_registrar" ? "college_dean" : "department_chair") && normalizeAllowedActions(step.allowed_actions).includes("receive"))
              .sort((a, b) => b.step_order - a.step_order)[0] || null
          : p_action === "endorse"
            ? steps.find((s) => s.step_order > currentOrder && s.assigned_role === "college_dean") || steps.find((s) => s.step_order > currentOrder) || null
            : (p_action === "approve" || p_action === "forward") && actingProfile?.role === "college_dean"
              ? steps.find((s) => s.step_order > currentOrder && s.assigned_role === "university_registrar") || steps.find((s) => s.step_order > currentOrder) || null
              : steps.find((s) => s.step_order > currentOrder) || null;

        if (p_action === "return" && !returnToStudent && !nextStep) {
          return { data: null, error: { message: "No previous office step is configured to receive this document" } };
        }

        const prevStatus = doc.current_status;
        const originDeptId = doc.current_department_id;
        const destinationDeptId = returnToStudent
          ? null
          : p_action === "return"
            ? doc.department_id
            : preserveStep
              ? doc.current_department_id
              : p_destination_department_id || nextStep?.assigned_department_id || originDeptId;

        const resolvedPublicRemarks = ["return", "request_additional_info"].includes(p_action)
          ? publicTrimmed || internalTrimmed
          : publicTrimmed || `Document status updated to ${newStatus}`;

        const resolvedInternalRemarks = internalTrimmed || publicTrimmed || `Document ${newStatus}`;

        // Starting review changes status while keeping the current reviewer step.
        doc.current_status = newStatus;
        if (!preserveStep && nextStep) {
          doc.current_step_id = nextStep.id;
        }
        doc.current_department_id = destinationDeptId;
        doc.current_handler_id = effectiveUserId;
        doc.updated_at = new Date().toISOString();
        if (["released", "archived", "rejected"].includes(newStatus)) {
          doc.completed_at = new Date().toISOString();
        } else {
          doc.completed_at = null;
        }

        // Add document log
        db.document_logs.push({
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          document_id: doc.id,
          action_taken: p_action,
          previous_status: prevStatus,
          new_status: newStatus,
          origin_department_id: originDeptId,
          destination_department_id: destinationDeptId,
          handled_by: effectiveUserId,
          internal_remarks: resolvedInternalRemarks,
          public_remarks: resolvedPublicRemarks,
          created_at: new Date().toISOString(),
        });

        // Add notification for student
        const studentProfile = db.profiles.find(
          (p) => p.email === doc.student_email || p.student_id === doc.student_id
        );
        if (studentProfile) {
          db.notifications.push({
            id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            user_id: studentProfile.id,
            document_id: doc.id,
            title: `Document ${newStatus.replace(/_/g, " ")}`,
            message: resolvedPublicRemarks || `Your request (${doc.tracking_no}) status changed to ${newStatus}.`,
            is_read: false,
            created_at: new Date().toISOString(),
          });
        }

        if (p_action === "return" && !returnToStudent && nextStep) {
          const recipients = db.profiles.filter((p) =>
            p.is_active &&
            p.role === nextStep.assigned_role &&
            (nextStep.assigned_role !== "department_chair" || p.department_id === destinationDeptId) &&
            (nextStep.assigned_role !== "college_dean" || p.college === doc.college)
          );
          for (const recipient of recipients) {
            db.notifications.push({
              id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              user_id: recipient.id,
              document_id: doc.id,
              title: "Document Returned to Your Office",
              message: `${doc.tracking_no} was returned to your office for further action.`,
              is_read: false,
              created_at: new Date().toISOString(),
            });
          }
        }

        saveLocalDB(db);
        return { data: true, error: null };
      }

      if (funcName === "resubmit_document") {
        const db = getLocalDB();
        const session = getStoredSession();
        const { p_document_id, p_remarks, p_user_id } = params || {};
        const effectiveUserId = p_user_id || session?.user?.id;

        if (!effectiveUserId) {
          return { data: null, error: { message: "Unauthorized: User authentication required" } };
        }

        const cleanRemarks = typeof p_remarks === "string" ? p_remarks.trim() : "";
        if (!cleanRemarks) {
          return { data: null, error: { message: "Please provide a response or summary of your resubmission" } };
        }

        const actingProfile = db.profiles.find((p) => p.id === effectiveUserId);
        if (!actingProfile) {
          return { data: null, error: { message: "User profile not found" } };
        }

        const doc = db.documents.find((d) => d.id === p_document_id);
        if (!doc) {
          return { data: null, error: { message: "Document not found" } };
        }

        const isOwnerStudent =
          actingProfile.role === "student" &&
          (actingProfile.student_id === doc.student_id ||
            actingProfile.email.toLowerCase() === String(doc.student_email || "").toLowerCase());

        if (!isOwnerStudent && actingProfile.role !== "system_admin") {
          return {
            data: null,
            error: { message: "Unauthorized: Only the owning student can resubmit this document" },
          };
        }

        if (!["returned", "additional_info_requested"].includes(doc.current_status)) {
          return {
            data: null,
            error: { message: "Only returned or additional-info-requested documents can be resubmitted" },
          };
        }

        if (doc.current_status === "returned" && doc.current_department_id !== null) {
          return {
            data: null,
            error: { message: "This document was returned to the department and cannot be resubmitted by the student" },
          };
        }

        const currentStep = db.workflow_steps.find((s) => s.id === doc.current_step_id);
        const stepOrder = currentStep?.step_order ?? 1;
        const prevStatus = doc.current_status;
        const previousDepartmentId = doc.current_department_id;
        const newStatus = stepOrder > 1 ? "under_review" : "submitted";

        doc.current_status = newStatus;
        doc.current_department_id = doc.department_id;
        doc.updated_at = new Date().toISOString();
        doc.completed_at = null;

        db.document_logs.push({
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          document_id: doc.id,
          action_taken: "submit",
          previous_status: prevStatus,
          new_status: newStatus,
          origin_department_id: previousDepartmentId,
          destination_department_id: doc.department_id,
          handled_by: effectiveUserId,
          internal_remarks: `Student resubmitted response: ${cleanRemarks}`,
          public_remarks: cleanRemarks,
          created_at: new Date().toISOString(),
        });

        // Notify active handlers for that step / department / college
        if (currentStep?.assigned_role) {
          const recipients = db.profiles.filter((p) => {
            if (!p.is_active || p.role !== currentStep.assigned_role) return false;
            if (currentStep.assigned_role === "department_chair") {
              return p.department_id === (doc.current_department_id || doc.department_id);
            }
            if (currentStep.assigned_role === "college_dean") {
              return p.college === doc.college;
            }
            return true;
          });

          for (const recipient of recipients) {
            db.notifications.push({
              id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              user_id: recipient.id,
              document_id: doc.id,
              title: "Student Resubmitted Document",
              message: `Student ${doc.student_name} resubmitted ${doc.tracking_no}: ${cleanRemarks}`,
              is_read: false,
              created_at: new Date().toISOString(),
            });
          }
        } else if (doc.current_handler_id) {
          db.notifications.push({
            id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
            user_id: doc.current_handler_id,
            document_id: doc.id,
            title: "Student Resubmitted Document",
            message: `Student ${doc.student_name} resubmitted ${doc.tracking_no}: ${cleanRemarks}`,
            is_read: false,
            created_at: new Date().toISOString(),
          });
        }

        saveLocalDB(db);
        return { data: true, error: null };
      }

      return { data: null, error: { message: `RPC ${funcName} not implemented in local mode` } };
    },

    channel(_name: string) {
      return {
        on(_event: string, _filter: any, _callback: any) {
          return this;
        },
        subscribe() {
          return {
            unsubscribe() {},
          };
        },
      };
    },

    storage: {
      from(bucket: string) {
        return {
          async upload(path: string, file: Blob, _options?: any) {
            try {
              await putLocalFile(bucket, path, file);
              return { data: { path }, error: null };
            } catch (err: any) {
              return { data: null, error: { message: err?.message || "Failed to store local file" } };
            }
          },

          async createSignedUrl(path: string, _expiresIn: number) {
            if (!path) {
              return { data: null, error: { message: "File path is required" } };
            }
            if (path.startsWith("/") || path.startsWith("http") || path.startsWith("blob:")) {
              return { data: { signedUrl: path }, error: null };
            }
            const blobUrl = await createLocalFileUrl(bucket, path);
            if (blobUrl) {
              return { data: { signedUrl: blobUrl }, error: null };
            }
            const blob = await getLocalFileBlob(bucket, path);
            if (blob) {
              return { data: { signedUrl: `blob:local/${bucket}/${path}` }, error: null };
            }
            return { data: null, error: { message: "Local file not found in browser storage" } };
          },

          getPublicUrl(path: string) {
            if (path.startsWith("/") || path.startsWith("http") || path.startsWith("blob:")) {
              return { data: { publicUrl: path } };
            }
            return { data: { publicUrl: `/uploads/${path}` } };
          },

          async remove(paths: string[]) {
            try {
              await removeLocalFiles(bucket, paths);
              return { data: paths.map((name) => ({ name })), error: null };
            } catch (err: any) {
              return { data: null, error: { message: err?.message || "Failed to remove local files" } };
            }
          },
        };
      },
    },
  };
}
