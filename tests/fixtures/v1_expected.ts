export interface FixtureProject {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface FixtureProjectPath {
  readonly id: string;
  readonly project_id: string;
  readonly path: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface FixtureState {
  readonly id: string;
  readonly project_id: string | null;
  readonly name: string;
  readonly kind: "open" | "parked" | "closed";
  readonly sort_order: number;
}

export interface FixtureTag {
  readonly id: string;
  readonly project_id: string | null;
  readonly name: string;
  readonly description: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export const FIXTURE_V1_TIMESTAMP = "2026-01-15T10:00:00.000Z";

export const FIXTURE_V1_PROJECTS: readonly FixtureProject[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    slug: "hoshin-demo",
    name: "Hoshin Demo",
    description: "Standard project with multiple paths, states, and tags.",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    slug: "nullable-fields",
    name: "Nullable Fields",
    description: null,
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    slug: "edge-cases-unicode",
    name: 'Café "Quotes" & 日本語 — v1',
    description:
      'Line 1 with \'single\' and "double" quotes\nLine 2 JSON: {"harness":"opencode","session_id":"ses_demo_01","flags":[1,true,null]}',
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
];

export const FIXTURE_V1_PROJECT_PATHS: readonly FixtureProjectPath[] = [
  {
    id: "20000000-0000-4000-8000-000000000001",
    project_id: "10000000-0000-4000-8000-000000000001",
    path: "/workspace/hoshin-demo",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    project_id: "10000000-0000-4000-8000-000000000001",
    path: "/workspace/hoshin-demo-worktree",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "20000000-0000-4000-8000-000000000003",
    project_id: "10000000-0000-4000-8000-000000000003",
    path: "c:\\workspace\\edge-cases",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
];

export const FIXTURE_V1_CUSTOM_STATES: readonly FixtureState[] = [
  {
    id: "30000000-0000-4000-8000-000000000001",
    project_id: null,
    name: "in-progress",
    kind: "open",
    sort_order: 15,
  },
  {
    id: "30000000-0000-4000-8000-000000000002",
    project_id: "10000000-0000-4000-8000-000000000001",
    name: "open",
    kind: "open",
    sort_order: 5,
  },
  {
    id: "30000000-0000-4000-8000-000000000003",
    project_id: "10000000-0000-4000-8000-000000000003",
    name: "waiting-review",
    kind: "parked",
    sort_order: 25,
  },
];

export const FIXTURE_V1_TAGS: readonly FixtureTag[] = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    project_id: null,
    name: "bug",
    description: "Defect report",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "40000000-0000-4000-8000-000000000002",
    project_id: null,
    name: "needs-triage",
    description: null,
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "40000000-0000-4000-8000-000000000003",
    project_id: "10000000-0000-4000-8000-000000000001",
    name: "bug",
    description: "Project-scoped override of global bug tag",
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    project_id: "10000000-0000-4000-8000-000000000003",
    name: "metadata",
    description: '{"priority":"high","labels":["α","β","γ"],"nullable":null}',
    created_at: FIXTURE_V1_TIMESTAMP,
    updated_at: FIXTURE_V1_TIMESTAMP,
  },
];
