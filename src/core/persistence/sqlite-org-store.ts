/**
 * Durable org store (T-M6-01). Implements the OrgStore port; the format/
 * version discriminators (not stored as columns) are reattached on read.
 */
import type { DatabaseSync } from 'node:sqlite';
import type {
  Organization,
  Department,
  Position,
  OrgTask,
  OrgTaskFailureKind,
  OrgTaskOutcome,
  OrgTaskProgress,
  OrgTaskTransition,
  OrgGoal,
  OrgGoalPeriod,
  OrgGoalSchedule,
  OrgGoalStatus,
  OrgGoalTaskTemplate,
} from '../org/types.js';
import type { OrgStore, OrgSnapshot } from '../org/store.js';

const parse = <T>(json: string): T => JSON.parse(json) as T;
const opt = <T>(value: T | undefined): T | null => value ?? null;
/** Read credential refs; null/empty/malformed maps to undefined (no grants). */
function parseCredentialRefs(value: unknown): string[] | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  try {
    const refs = parse<unknown>(value);
    if (!Array.isArray(refs)) return undefined;
    const cleaned = refs.filter((r): r is string => typeof r === 'string' && r.trim() !== '');
    return cleaned.length ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read a position budget. Null/empty/malformed maps to undefined (no budget
 * configured — nothing is refused). Unknown keys are dropped on read.
 */
function parsePositionBudget(value: unknown): Position['budget'] {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  try {
    const raw = parse<unknown>(value);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
    const src = raw as Record<string, unknown>;
    const limits: NonNullable<Position['budget']> = {};
    for (const key of ['maxCostUsd', 'maxInputTokens', 'maxOutputTokens'] as const) {
      const limit = src[key];
      if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) limits[key] = limit;
    }
    return Object.keys(limits).length ? limits : undefined;
  } catch {
    return undefined;
  }
}

export class SqliteOrgStore implements OrgStore {
  constructor(private readonly db: DatabaseSync) {}

  // Organizations
  putOrganization(org: Organization): void {
    this.db
      .prepare(
        `INSERT INTO organizations (id, name, scale_tier, parent_id, concurrency_limit, code, created_at)
         VALUES (@id, @name, @scale_tier, @parent_id, @concurrency_limit, @code, @created_at)
         ON CONFLICT(id) DO UPDATE SET
           name=@name, scale_tier=@scale_tier, parent_id=@parent_id,
           concurrency_limit=@concurrency_limit, code=@code`,
      )
      .run({
        id: org.id,
        name: org.name,
        scale_tier: org.scaleTier,
        parent_id: opt(org.parentId),
        concurrency_limit: opt(org.concurrencyLimit),
        code: opt(org.code),
        created_at: org.createdAt,
      });
  }

  getOrganization(id: string): Organization | undefined {
    const row = this.db.prepare('SELECT * FROM organizations WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row
      ? {
          format: 'zeus-organization',
          version: 1,
          id: String(row.id),
          name: String(row.name),
          scaleTier: row.scale_tier as Organization['scaleTier'],
          ...(row.parent_id ? { parentId: String(row.parent_id) } : {}),
          ...(typeof row.concurrency_limit === 'number'
            ? { concurrencyLimit: row.concurrency_limit }
            : {}),
          ...(row.code ? { code: String(row.code) } : {}),
          createdAt: String(row.created_at),
        }
      : undefined;
  }

  listOrganizations(): Organization[] {
    const rows = this.db.prepare('SELECT id FROM organizations').all() as { id: string }[];
    return rows.map((r) => this.getOrganization(r.id)!);
  }

  // Departments
  putDepartment(dept: Department): void {
    this.db
      .prepare(
        `INSERT INTO departments (id, organization_id, name, mission, parent_id, created_at)
         VALUES (@id, @organization_id, @name, @mission, @parent_id, @created_at)
         ON CONFLICT(id) DO UPDATE SET
           organization_id=@organization_id, name=@name, mission=@mission, parent_id=@parent_id`,
      )
      .run({
        id: dept.id,
        organization_id: dept.organizationId,
        name: dept.name,
        mission: dept.mission,
        parent_id: opt(dept.parentId),
        created_at: dept.createdAt,
      });
  }

  getDepartment(id: string): Department | undefined {
    const row = this.db.prepare('SELECT * FROM departments WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row
      ? {
          format: 'zeus-department-v1',
          version: 1,
          id: String(row.id),
          organizationId: String(row.organization_id),
          name: String(row.name),
          mission: String(row.mission),
          ...(row.parent_id ? { parentId: String(row.parent_id) } : {}),
          createdAt: String(row.created_at),
        }
      : undefined;
  }

  listDepartments(organizationId?: string): Department[] {
    const rows = (organizationId === undefined
      ? this.db.prepare('SELECT id FROM departments').all()
      : this.db.prepare('SELECT id FROM departments WHERE organization_id = ?').all(
          organizationId,
        )) as { id: string }[];
    return rows.map((r) => this.getDepartment(r.id)!);
  }

  // Positions
  putPosition(pos: Position): void {
    this.db
      .prepare(
        `INSERT INTO positions (
          id, organization_id, department_id, name, responsibilities_json,
          required_skills_json, allowed_tools_json, credential_refs_json,
          decision_scope, budget_json, agent_id, created_at
        ) VALUES (
          @id, @organization_id, @department_id, @name, @responsibilities_json,
          @required_skills_json, @allowed_tools_json, @credential_refs_json,
          @decision_scope, @budget_json, @agent_id, @created_at
        )
        ON CONFLICT(id) DO UPDATE SET
          name=@name, responsibilities_json=@responsibilities_json,
          required_skills_json=@required_skills_json, allowed_tools_json=@allowed_tools_json,
          credential_refs_json=@credential_refs_json,
          decision_scope=@decision_scope, budget_json=@budget_json, agent_id=@agent_id`,
      )
      .run({
        id: pos.id,
        organization_id: pos.organizationId,
        department_id: pos.departmentId,
        name: pos.name,
        responsibilities_json: JSON.stringify(pos.responsibilities),
        required_skills_json: JSON.stringify(pos.requiredSkills),
        allowed_tools_json: JSON.stringify(pos.allowedTools),
        credential_refs_json: JSON.stringify(pos.credentialRefs ?? []),
        decision_scope: pos.decisionScope,
        budget_json: pos.budget ? JSON.stringify(pos.budget) : null,
        agent_id: opt(pos.agentId),
        created_at: pos.createdAt,
      });
  }

  getPosition(id: string): Position | undefined {
    const row = this.db.prepare('SELECT * FROM positions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    const credentialRefs = row ? parseCredentialRefs(row.credential_refs_json) : undefined;
    const budget = row ? parsePositionBudget(row.budget_json) : undefined;
    return row
      ? {
          format: 'zeus-position',
          version: 1,
          id: String(row.id),
          organizationId: String(row.organization_id),
          departmentId: String(row.department_id),
          name: String(row.name),
          responsibilities: parse<string[]>(row.responsibilities_json as string),
          requiredSkills: parse<string[]>(row.required_skills_json as string),
          allowedTools: parse<string[]>(row.allowed_tools_json as string),
          ...(credentialRefs ? { credentialRefs } : {}),
          decisionScope: row.decision_scope as Position['decisionScope'],
          ...(budget ? { budget } : {}),
          ...(row.agent_id ? { agentId: String(row.agent_id) } : {}),
          createdAt: String(row.created_at),
        }
      : undefined;
  }

  listPositions(organizationId?: string): Position[] {
    const rows = (organizationId === undefined
      ? this.db.prepare('SELECT id FROM positions').all()
      : this.db.prepare('SELECT id FROM positions WHERE organization_id = ?').all(
          organizationId,
        )) as { id: string }[];
    return rows.map((r) => this.getPosition(r.id)!);
  }

  // Tasks
  putTask(task: OrgTask): void {
    this.db
      .prepare(
        `INSERT INTO org_tasks (
          id, organization_id, title, payload_json, required_skill, position_id,
          employee_id,
          assigned_agent_id, run_id, status, decision_id, result_json, error,
          attempts, failed_kind, progress_json, next_attempt_at, deadline_at,
          idempotency_key, unmatched_reason, workspace_path, outcome_json,
          workspace_base_repo, workspace_base_ref, workspace_policy,
          review_required, depends_on_json, transitions_json, created_at, updated_at
        ) VALUES (
          @id, @organization_id, @title, @payload_json, @required_skill, @position_id,
          @employee_id,
          @assigned_agent_id, @run_id, @status, @decision_id, @result_json, @error,
          @attempts, @failed_kind, @progress_json, @next_attempt_at, @deadline_at,
          @idempotency_key, @unmatched_reason, @workspace_path, @outcome_json,
          @workspace_base_repo, @workspace_base_ref, @workspace_policy,
          @review_required, @depends_on_json, @transitions_json, @created_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          title=@title, payload_json=@payload_json, required_skill=@required_skill,
          position_id=@position_id, employee_id=@employee_id,
          assigned_agent_id=@assigned_agent_id, run_id=@run_id, status=@status,
          decision_id=@decision_id, result_json=@result_json, error=@error,
          attempts=@attempts, failed_kind=@failed_kind, progress_json=@progress_json,
          next_attempt_at=@next_attempt_at, deadline_at=@deadline_at,
          idempotency_key=@idempotency_key, unmatched_reason=@unmatched_reason,
          workspace_path=@workspace_path, outcome_json=@outcome_json,
          workspace_base_repo=@workspace_base_repo, workspace_base_ref=@workspace_base_ref,
          workspace_policy=@workspace_policy, review_required=@review_required,
          depends_on_json=@depends_on_json, transitions_json=@transitions_json,
          updated_at=@updated_at`,
      )
      .run({
        id: task.id,
        organization_id: task.organizationId,
        title: task.title,
        payload_json: JSON.stringify(task.payload),
        required_skill: opt(task.requiredSkill),
        position_id: opt(task.positionId),
        employee_id: opt(task.employeeId),
        assigned_agent_id: opt(task.assignedAgentId),
        run_id: opt(task.runId),
        status: task.status,
        decision_id: opt(task.decisionId),
        result_json: opt(task.result ? JSON.stringify(task.result) : undefined),
        error: opt(task.error),
        attempts: task.attempts ?? 0,
        failed_kind: opt(task.failedKind),
        progress_json: opt(task.progress && task.progress.length ? JSON.stringify(task.progress) : undefined),
        next_attempt_at: opt(task.nextAttemptAt),
        deadline_at: opt(task.deadlineAt),
        idempotency_key: opt(task.idempotencyKey),
        unmatched_reason: opt(task.unmatchedReason),
        workspace_path: opt(task.workspacePath),
        workspace_base_repo: opt(task.workspaceBaseRepo),
        workspace_base_ref: opt(task.workspaceBaseRef),
        workspace_policy: opt(task.workspacePolicy),
        review_required: task.reviewRequired ? 1 : null,
        outcome_json: opt(task.outcome ? JSON.stringify(task.outcome) : undefined),
        depends_on_json: opt(task.dependsOn?.length ? JSON.stringify(task.dependsOn) : undefined),
        transitions_json: JSON.stringify(task.transitions),
        created_at: task.createdAt,
        updated_at: task.updatedAt,
      });
  }

  deleteTask(id: string): boolean {
    const result = this.db.prepare('DELETE FROM org_tasks WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  getTask(id: string): OrgTask | undefined {
    const row = this.db.prepare('SELECT * FROM org_tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row
      ? {
          format: 'zeus-org-task',
          version: 1,
          id: String(row.id),
          organizationId: String(row.organization_id),
          title: String(row.title),
          payload: parse(row.payload_json as string),
          ...(row.required_skill ? { requiredSkill: String(row.required_skill) } : {}),
          ...(row.position_id ? { positionId: String(row.position_id) } : {}),
          ...(row.employee_id ? { employeeId: String(row.employee_id) } : {}),
          ...(row.assigned_agent_id ? { assignedAgentId: String(row.assigned_agent_id) } : {}),
          ...(row.run_id ? { runId: String(row.run_id) } : {}),
          status: row.status as OrgTask['status'],
          ...(row.decision_id ? { decisionId: String(row.decision_id) } : {}),
          ...(row.result_json ? { result: parse(row.result_json as string) } : {}),
          ...(row.error ? { error: String(row.error) } : {}),
          ...(typeof row.attempts === 'number' && row.attempts > 0
            ? { attempts: row.attempts }
            : {}),
          ...(row.failed_kind ? { failedKind: String(row.failed_kind) as OrgTaskFailureKind } : {}),
          ...(row.progress_json ? { progress: parse<OrgTaskProgress[]>(row.progress_json as string) } : {}),
          ...(row.next_attempt_at ? { nextAttemptAt: String(row.next_attempt_at) } : {}),
          ...(row.deadline_at ? { deadlineAt: String(row.deadline_at) } : {}),
          ...(row.idempotency_key ? { idempotencyKey: String(row.idempotency_key) } : {}),
          ...(row.unmatched_reason
            ? { unmatchedReason: String(row.unmatched_reason) }
            : {}),
          ...(row.archived ? { archived: true } : {}),
          ...(row.workspace_path ? { workspacePath: String(row.workspace_path) } : {}),
          ...(row.workspace_base_repo
            ? { workspaceBaseRepo: String(row.workspace_base_repo) }
            : {}),
          ...(row.workspace_base_ref ? { workspaceBaseRef: String(row.workspace_base_ref) } : {}),
          ...(row.workspace_policy
            ? { workspacePolicy: String(row.workspace_policy) as 'archive' | 'discard' }
            : {}),
          ...(row.review_required ? { reviewRequired: true } : {}),
          ...(row.outcome_json
            ? { outcome: parse<OrgTaskOutcome>(String(row.outcome_json)) }
            : {}),
          ...(row.depends_on_json
            ? { dependsOn: parse<string[]>(String(row.depends_on_json)) }
            : {}),
          transitions: parse<OrgTaskTransition[]>(row.transitions_json as string),
          createdAt: String(row.created_at),
          updatedAt: String(row.updated_at),
        }
      : undefined;
  }

  getTaskByIdempotencyKey(organizationId: string, idempotencyKey: string): OrgTask | undefined {
    const row = this.db
      .prepare('SELECT id FROM org_tasks WHERE organization_id = ? AND idempotency_key = ?')
      .get(organizationId, idempotencyKey) as { id: string } | undefined;
    return row ? this.getTask(row.id) : undefined;
  }

  listTasks(organizationId?: string): OrgTask[] {
    const rows = (organizationId === undefined
      ? this.db.prepare('SELECT id FROM org_tasks WHERE archived = 0').all()
      : this.db.prepare('SELECT id FROM org_tasks WHERE organization_id = ? AND archived = 0').all(
          organizationId,
        )) as { id: string }[];
    return rows.map((r) => this.getTask(r.id)!);
  }

  // ── F5.1 goals ────────────────────────────────────────────────────────
  putGoal(goal: OrgGoal): void {
    this.db
      .prepare(
        `INSERT INTO org_goals
           (id, organization_id, title, period, status, project_id, schedule_json,
            task_template_json, template_ref, created_at, updated_at)
         VALUES (@id, @organization_id, @title, @period, @status, @project_id, @schedule_json,
            @task_template_json, @template_ref, @created_at, @updated_at)
         ON CONFLICT(id) DO UPDATE SET
           title=@title, period=@period, status=@status, project_id=@project_id,
           schedule_json=@schedule_json, task_template_json=@task_template_json,
           template_ref=@template_ref, updated_at=@updated_at`,
      )
      .run({
        id: goal.id,
        organization_id: goal.organizationId,
        title: goal.title,
        period: goal.period,
        status: goal.status,
        project_id: opt(goal.projectId),
        schedule_json: opt(goal.schedule ? JSON.stringify(goal.schedule) : undefined),
        task_template_json: opt(goal.taskTemplate ? JSON.stringify(goal.taskTemplate) : undefined),
        template_ref: opt(goal.templateRef),
        created_at: goal.createdAt,
        updated_at: goal.updatedAt,
      });
  }

  getGoal(id: string): OrgGoal | undefined {
    const row = this.db.prepare('SELECT * FROM org_goals WHERE id = ?').get(id) as
      | Record<string, string | null>
      | undefined;
    return row ? goalFromRow(row) : undefined;
  }

  listGoals(organizationId?: string): OrgGoal[] {
    const rows = (organizationId === undefined
      ? this.db.prepare('SELECT * FROM org_goals ORDER BY created_at, id').all()
      : this.db
          .prepare('SELECT * FROM org_goals WHERE organization_id = ? ORDER BY created_at, id')
          .all(organizationId)) as unknown as Record<string, string | null>[];
    return rows.map(goalFromRow);
  }

  deleteGoal(id: string): boolean {
    const result = this.db.prepare('DELETE FROM org_goals WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  exportSnapshot(): OrgSnapshot {
    return {
      organizations: this.listOrganizations(),
      departments: this.listDepartments(),
      positions: this.listPositions(),
      tasks: this.listTasks(),
      goals: this.listGoals(),
    };
  }

  importSnapshot(snapshot: OrgSnapshot): void {
    for (const org of snapshot.organizations) this.putOrganization(org);
    for (const dept of snapshot.departments) this.putDepartment(dept);
    for (const pos of snapshot.positions) this.putPosition(pos);
    for (const task of snapshot.tasks) this.putTask(task);
    for (const goal of snapshot.goals ?? []) this.putGoal(goal);
  }
}


function goalFromRow(row: Record<string, string | null>): OrgGoal {
  return {
    format: 'zeus-org-goal',
    version: 1,
    id: String(row.id),
    organizationId: String(row.organization_id),
    title: String(row.title),
    period: String(row.period) as OrgGoalPeriod,
    status: String(row.status) as OrgGoalStatus,
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    ...(row.schedule_json
      ? { schedule: parse<OrgGoalSchedule>(String(row.schedule_json)) }
      : {}),
    ...(row.task_template_json
      ? { taskTemplate: parse<OrgGoalTaskTemplate>(String(row.task_template_json)) }
      : {}),
    ...(row.template_ref ? { templateRef: String(row.template_ref) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}
