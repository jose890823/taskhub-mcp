// ─── API Response Envelope ────────────────────────────────────────
export interface ApiResponse<T = unknown> {
  success: boolean;
  data: T;
  message?: string;
  timestamp: string;
  path: string;
}

export interface PaginatedResponse<T = unknown> extends ApiResponse<T[]> {
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  timestamp: string;
  path: string;
}

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role?: string;
  roles?: string[];
  emailVerified: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

/** Response of GET /auth/whoami (metadata only; never contains a token). */
export interface WhoAmI {
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    roles?: string[];
    isActive: boolean;
  };
  authType: 'api-key' | 'jwt';
  /** null when the identity is not an API key. */
  key: { id: string; projectId: string; scopes: string[] } | null;
}

// ─── Context (.taskhub.json) ──────────────────────────────────────
export interface SubProjectEntry {
  path: string;         // Relative path from .taskhub.json, e.g. "./backend"
  projectId: string;
  projectName: string;
  systemCode: string;
}

export interface ProjectContext {
  projectId: string;
  projectName: string;
  projectSlug: string;
  systemCode: string;
  organizationId: string | null;
  organizationName: string | null;
  subProjects?: SubProjectEntry[];  // Optional: sub-project path mappings
}

// ─── Organizations ────────────────────────────────────────────────
export interface Organization {
  id: string;
  name: string;
  slug: string;
  systemCode: string;
  description: string | null;
  createdAt: string;
}

export interface OrganizationMember {
  id: string;
  role: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
  joinedAt: string;
}

// ─── Projects ─────────────────────────────────────────────────────
export interface Project {
  id: string;
  name: string;
  slug: string;
  systemCode: string;
  description: string | null;
  organizationId: string | null;
  organization?: Organization;
  parentId?: string | null;
  parent?: { id: string; name: string; systemCode: string } | null;
  childCount?: number;
  createdAt: string;
}

export interface ProjectDetail extends Project {
  members?: ProjectMember[];
  statuses?: TaskStatus[];
  modules?: ProjectModule[];
}

export interface ProjectMember {
  id: string;
  role: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
}

export interface ProjectModule {
  id: string;
  name: string;
  systemCode: string;
}

// ─── Task Statuses ────────────────────────────────────────────────
export interface TaskStatus {
  id: string;
  name: string;
  color: string;
  position: number;
  isDefault: boolean;
  isCompleted: boolean;
}

export type TaskAiUsageStatus =
  | 'recorded'
  | 'not_registered'
  | 'partial'
  | 'not_applicable';

export interface TaskAiUsageSummary {
  status: TaskAiUsageStatus;
  executionCount: number;
  inputTokens: number | string | null;
  outputTokens: number | string | null;
  totalTokens: number | string | null;
  confirmedInputTokens: number | string | null;
  confirmedOutputTokens: number | string | null;
  confirmedTotalTokens: number | string | null;
  reasonCodes: string[];
  reasons: string[];
}

export interface TaskAiUsageExecution {
  id: string;
  taskId: string;
  provider: string | null;
  model: string | null;
  source: string | null;
  executionId: string | null;
  inputTokens: number | string | null;
  outputTokens: number | string | null;
  totalTokens: number | string | null;
  status: TaskAiUsageStatus;
  reasonCode: string | null;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Tasks ────────────────────────────────────────────────────────
export interface Task {
  id: string;
  title: string;
  description: string | null;
  type: 'project' | 'daily';
  priority: string;
  systemCode: string;
  statusId: string | null;
  status?: TaskStatus;
  projectId: string | null;
  project?: { id: string; name: string; slug: string };
  parentId: string | null;
  assignees?: TaskAssignee[];
  /** Who created the task (backends before this field omit it). */
  createdBy?: PersonRef | null;
  scheduledDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  aiUsage?: TaskAiUsageSummary;
}

export interface TaskAssignee {
  id: string;
  user?: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  };
  /** Flat shape returned by hydrated backend responses */
  firstName?: string;
  lastName?: string;
  email?: string;
  /** Who assigned this person; null on assignments older than the record. */
  assignedBy?: PersonRef | null;
}

/** A person beside a task: who created it, or who assigned someone. */
export interface PersonRef {
  id: string;
  firstName: string;
  lastName: string;
}

// ─── Comments ─────────────────────────────────────────────────────
export interface Comment {
  id: string;
  content: string;
  taskId: string;
  userId: string;
  user?: {
    id: string;
    firstName: string;
    lastName: string;
  };
  createdAt: string;
  updatedAt: string;
}

// ─── Notifications ────────────────────────────────────────────────
export interface Notification {
  id: string;
  type: string;
  title: string;
  message: string;
  readAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

// ─── Invitations ──────────────────────────────────────────────────
export interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  token: string;
  expiresAt: string;
  createdAt: string;
}

// ─── Activity ─────────────────────────────────────────────────────
export interface ActivityLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface DailySummary {
  date: string;
  tasksCreated: number;
  tasksCompleted: number;
  commentsAdded: number;
  activities: ActivityLog[];
}

// ─── Search ───────────────────────────────────────────────────────
export interface SearchResult {
  type: string;
  entity: Record<string, unknown>;
}

// ─── Requirements ─────────────────────────────────────────────────

export interface RequirementProgress {
  totalTasks: number;
  completedTasks: number;
  /** null when no task is linked ("no tasks", never 0 %). */
  percent: number | null;
  hasTasks: boolean;
  isFullyCompleted: boolean;
}

export interface Requirement {
  id: string;
  projectId: string;
  moduleId: string | null;
  code: string;
  type: 'functional' | 'non_functional';
  title: string;
  description: string | null;
  acceptanceCriteria: string | null;
  priority: string;
  status: 'draft' | 'active' | 'done' | 'discarded';
  position: number;
  progress: RequirementProgress;
}

export interface RequirementDetail extends Requirement {
  notesCount: number;
  tasks: Array<{
    id: string;
    systemCode: string | null;
    title: string;
    completedAt: string | null;
    status: { name: string; isCompleted: boolean } | null;
  }>;
}

export interface RequirementsSummary {
  projectId: string;
  total: number;
  done: number;
  percentDone: number | null;
  discarded: number;
  byType: Record<'functional' | 'non_functional', { total: number; done: number }>;
  withoutTasks: number;
  fullyProgressed: number;
}

export interface RequirementImportResult {
  totalFound: number;
  created: Array<{ id: string; code: string; type: string; title: string }>;
  skipped: Array<{ code: string; line: number; reason: string }>;
}
