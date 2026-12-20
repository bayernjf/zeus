/**
 * Durable org store (T-M6-01). Implements the OrgStore port; the format/
 * version discriminators (not stored as columns) are reattached on read.
 */
import type { DatabaseSync } from 'node:sqlite';
import { unknownText } from '../../util/unknown-text.js';
import type {
  Organization,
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
          id: unknownText(row.id),
          name: unknownText(row.name),
          scaleTier: row.scale_tier as Organization['scaleTier'],
          ...(row.parent_id ? { parentId: unknownText(row.parent_id) } : {}),
          ...(typeof row.concurrency_limit === 'number'
            ? { concurrencyLimit: row.concurrency_limit }
            : {}),
          ...(row.code ? { code: unknownText(row.code) } : {}),
          createdAt: unknownText(row.created_at),
        }
      : undefined;
  }

  listOrganizations(): Organization[] {
    const rows = this.db.prepare('SELECT id FROM organizations').all() as { id: string }[];
    return rows.map((r) => this.getOrganization(r.id)!);
  }

  // Tasks
  putTask(task: OrgTask): void {
    this.db
      .prepare(
        `INSERT INTO org_tasks (
          id, organization_id, title, payload_json, required_skill,
          employee_id,
          assigned_agent_id, run_id, status, decision_id, result_json, error,
          attempts, failed_kind, progress_json, next_attempt_at, deadline_at,
          idempotency_key, unmatched_reason, workspace_path, outcome_json,
          workspace_base_repo, workspace_base_ref, workspace_policy,
          review_required, depends_on_json, transitions_json, created_at, updated_at
        ) VALUES (
          @id, @organization_id, @title, @payload_json, @required_skill,
          @employee_id,
          @assigned_agent_id, @run_id, @status, @decision_id, @result_json, @error,
          @attempts, @failed_kind, @progress_json, @next_attempt_at, @deadline_at,
          @idempotency_key, @unmatched_reason, @workspace_path, @outcome_json,
          @workspace_base_repo, @workspace_base_ref, @workspace_policy,
          @review_required, @depends_on_json, @transitions_json, @created_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          title=@title, payload_json=@payload_json, required_skill=@required_skill,
          employee_id=@employee_id,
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
          id: unknownText(row.id),
          organizationId: unknownText(row.organization_id),
          title: unknownText(row.title),
          payload: parse(row.payload_json as string),
          ...(row.required_skill ? { requiredSkill: unknownText(row.required_skill) } : {}),
          ...(row.employee_id ? { employeeId: unknownText(row.employee_id) } : {}),
          ...(row.assigned_agent_id ? { assignedAgentId: unknownText(row.assigned_agent_id) } : {}),
          ...(row.run_id ? { runId: unknownText(row.run_id) } : {}),
          status: row.status as OrgTask['status'],
          ...(row.decision_id ? { decisionId: unknownText(row.decision_id) } : {}),
          ...(row.result_json ? { result: parse(row.result_json as string) } : {}),
          ...(row.error ? { error: unknownText(row.error) } : {}),
          ...(typeof row.attempts === 'number' && row.attempts > 0
            ? { attempts: row.attempts }
            : {}),
          ...(row.failed_kind ? { failedKind: unknownText(row.failed_kind) as OrgTaskFailureKind } : {}),
          ...(row.progress_json ? { progress: parse<OrgTaskProgress[]>(row.progress_json as string) } : {}),
          ...(row.next_attempt_at ? { nextAttemptAt: unknownText(row.next_attempt_at) } : {}),
          ...(row.deadline_at ? { deadlineAt: unknownText(row.deadline_at) } : {}),
          ...(row.idempotency_key ? { idempotencyKey: unknownText(row.idempotency_key) } : {}),
          ...(row.unmatched_reason
            ? { unmatchedReason: unknownText(row.unmatched_reason) }
            : {}),
          ...(row.archived ? { archived: true } : {}),
          ...(row.workspace_path ? { workspacePath: unknownText(row.workspace_path) } : {}),
          ...(row.workspace_base_repo
            ? { workspaceBaseRepo: unknownText(row.workspace_base_repo) }
            : {}),
          ...(row.workspace_base_ref ? { workspaceBaseRef: unknownText(row.workspace_base_ref) } : {}),
          ...(row.workspace_policy
            ? { workspacePolicy: unknownText(row.workspace_policy) as 'archive' | 'discard' }
            : {}),
          ...(row.review_required ? { reviewRequired: true } : {}),
          ...(row.outcome_json
            ? { outcome: parse<OrgTaskOutcome>(unknownText(row.outcome_json)) }
            : {}),
          ...(row.depends_on_json
            ? { dependsOn: parse<string[]>(unknownText(row.depends_on_json)) }
            : {}),
          transitions: parse<OrgTaskTransition[]>(row.transitions_json as string),
          createdAt: unknownText(row.created_at),
          updatedAt: unknownText(row.updated_at),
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
      tasks: this.listTasks(),
      goals: this.listGoals(),
    };
  }

  importSnapshot(snapshot: OrgSnapshot): void {
    for (const org of snapshot.organizations) this.putOrganization(org);
    for (const task of snapshot.tasks) this.putTask(task);
    for (const goal of snapshot.goals ?? []) this.putGoal(goal);
  }
}


function goalFromRow(row: Record<string, string | null>): OrgGoal {
  return {
    format: 'zeus-org-goal',
    version: 1,
    id: unknownText(row.id),
    organizationId: unknownText(row.organization_id),
    title: unknownText(row.title),
    period: unknownText(row.period) as OrgGoalPeriod,
    status: unknownText(row.status) as OrgGoalStatus,
    ...(row.project_id ? { projectId: unknownText(row.project_id) } : {}),
    ...(row.schedule_json
      ? { schedule: parse<OrgGoalSchedule>(unknownText(row.schedule_json)) }
      : {}),
    ...(row.task_template_json
      ? { taskTemplate: parse<OrgGoalTaskTemplate>(unknownText(row.task_template_json)) }
      : {}),
    ...(row.template_ref ? { templateRef: unknownText(row.template_ref) } : {}),
    createdAt: unknownText(row.created_at),
    updatedAt: unknownText(row.updated_at),
  };
}
