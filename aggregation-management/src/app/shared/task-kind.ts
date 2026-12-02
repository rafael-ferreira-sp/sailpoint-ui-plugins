import type { TaskStatus } from '../api/models';

/** The aggregations the plugin tells apart in task status. */
export type TaskKind = 'account' | 'entitlement' | 'dataset' | 'discovery';

export interface ParentNameMapping {
  /** `taskDefinitionSummary.parentName`, compared case-insensitively. */
  readonly parentName: string;
  readonly kind: TaskKind;
  /** Seen in a real tenant. Unverified names are best guesses to check against `GET /task-status/v1`. */
  readonly verified: boolean;
}

/**
 * The one place that says which task belongs to which aggregation: the name of the
 * task's parent definition, `taskDefinitionSummary.parentName`. Task-status is never
 * filtered by `type`; the plugin reads recent tasks and classifies them with this list.
 * A task whose parentName is present but not listed here is ignored.
 */
export const PARENT_NAME_MAPPINGS: readonly ParentNameMapping[] = [
  { parentName: 'Cloud Account Aggregation', kind: 'account', verified: true },
  { parentName: 'Resource Aggregation', kind: 'dataset', verified: true },
  // UNVERIFIED best guesses.
  { parentName: 'Cloud Group Aggregation', kind: 'entitlement', verified: false },
  { parentName: 'Dataset Aggregation', kind: 'dataset', verified: false },
  { parentName: 'Application Discovery', kind: 'discovery', verified: false },
];

const KIND_BY_PARENT_NAME: ReadonlyMap<string, TaskKind> = new Map(PARENT_NAME_MAPPINGS.map((m) => [m.parentName.toLowerCase(), m.kind]));

/**
 * Fallback for tasks with no parentName: `type` values and name keywords, matched against
 * `type`, `uniqueName`, `taskDefinitionSummary.uniqueName` and `parentName`. Never consulted
 * when a parentName is present.
 */
export const FALLBACK_TYPES: Readonly<Record<TaskKind, readonly string[]>> = {
  account: ['CLOUD_ACCOUNT_AGGREGATION'],
  entitlement: ['CLOUD_GROUP_AGGREGATION'],
  dataset: ['MACHINE_IDENTITY_AGGREGATION', 'AI_AGENT_AGGREGATION'],
  discovery: ['SOURCE_APPLICATION_DISCOVERY', 'APPLICATION_DISCOVERY'],
};

export const FALLBACK_KEYWORDS: Readonly<Record<TaskKind, RegExp>> = {
  account: /cloud\s*account\s*aggregation/i,
  entitlement: /cloud\s*group\s*aggregation|entitlement\s*aggregation/i,
  dataset: /dataset|resource|machine[\s_-]*identity|ai[\s_-]*agent/i,
  discovery: /discover/i,
};

const KINDS: readonly TaskKind[] = ['account', 'entitlement', 'discovery', 'dataset'];

function parentNameOf(task: TaskStatus): string {
  return (task.taskDefinitionSummary?.parentName ?? task.parentName ?? '').trim();
}

/** Which aggregation a task is, or `null` for any other task. */
export function classifyTask(task: TaskStatus): TaskKind | null {
  const parentName = parentNameOf(task);
  if (parentName) {
    return KIND_BY_PARENT_NAME.get(parentName.toLowerCase()) ?? null;
  }
  const labels = [task.type, task.uniqueName, task.taskDefinitionSummary?.uniqueName].filter(
    (v): v is string => typeof v === 'string' && v.length > 0,
  );
  const byType = KINDS.find((kind) => labels.some((label) => FALLBACK_TYPES[kind].includes(label)));
  return byType ?? KINDS.find((kind) => labels.some((label) => FALLBACK_KEYWORDS[kind].test(label))) ?? null;
}
