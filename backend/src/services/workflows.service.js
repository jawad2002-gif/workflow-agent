import { query } from '../db/pool.js';
import { AppError } from '../utils/AppError.js';
import { validateGraph, compileGraph } from '../workflows/graph.js';
import { createRun, continueRun } from '../agent/agent.js';
import { logger } from '../utils/logger.js';

const COLS = `id, name, description, graph, version, created_by AS "createdBy", updated_by AS "updatedBy",
              created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function listWorkflows() {
  const { rows } = await query(
    `SELECT w.id, w.name, w.description, w.version, w.updated_by AS "updatedBy", w.updated_at AS "updatedAt",
            jsonb_array_length(w.graph->'nodes') AS "nodeCount",
            (SELECT count(*)::int FROM agent_runs r WHERE r.workflow_id = w.id) AS "runCount"
       FROM workflows w ORDER BY w.updated_at DESC`,
  );
  return rows;
}

export async function getWorkflow(id) {
  const { rows } = await query(`SELECT ${COLS} FROM workflows WHERE id = $1`, [id]);
  if (!rows[0]) throw new AppError('Workflow not found', 404, 'NOT_FOUND');
  return rows[0];
}

// A workflow can be saved while unfinished, but the diagram must be well-formed.
function cleanGraph(graph) {
  const v = validateGraph(graph);
  if (!v.graph) throw new AppError('The diagram is not valid', 400, 'BAD_GRAPH');
  return v.graph;
}

export async function createWorkflow({ name, description = '', graph }, user) {
  const g = cleanGraph(graph);
  const { rows } = await query(
    `INSERT INTO workflows (name, description, graph, created_by, updated_by) VALUES ($1,$2,$3,$4,$4) RETURNING ${COLS}`,
    [name, description, JSON.stringify(g), user.email],
  );
  return rows[0];
}

export async function updateWorkflow(id, changes, user) {
  const old = await getWorkflow(id);
  const g = changes.graph ? cleanGraph(changes.graph) : old.graph;
  const { rows } = await query(
    `UPDATE workflows SET name = $2, description = $3, graph = $4, version = version + 1, updated_by = $5, updated_at = now()
      WHERE id = $1 RETURNING ${COLS}`,
    [id, changes.name ?? old.name, changes.description ?? old.description, JSON.stringify(g), user.email],
  );
  return rows[0];
}

export async function deleteWorkflow(id) {
  const old = await getWorkflow(id);
  await query('DELETE FROM workflows WHERE id = $1', [id]);
  return old;
}

/** Checks a diagram and shows what the agents would be asked to do. Does not run anything. */
export function previewGraph(graph, name = 'Workflow') {
  const v = validateGraph(graph);
  const compiled = v.ok ? compileGraph(v.resolved, name) : null;
  return { ok: v.ok, errors: v.errors, warnings: v.warnings, prompt: compiled?.prompt ?? null, plan: compiled?.plan ?? null };
}

/** Runs a SAVED workflow. The saved version is what runs, never unsaved changes on the screen. */
export async function runWorkflow(id, user = null) {
  const w = await getWorkflow(id);
  const v = validateGraph(w.graph);
  if (!v.ok) throw new AppError('Fix the problems in this workflow before running it', 400, 'WORKFLOW_INVALID');
  const { prompt, plan } = compileGraph(v.resolved, w.name);
  const run = await createRun(prompt, { plan, workflowId: w.id, workflowVersion: w.version, startedBy: user?.email ?? null });
  continueRun(run.id).catch((err) => logger.error({ err, runId: run.id }, 'Background run crashed'));
  return { run, workflow: { id: w.id, name: w.name, version: w.version } };
}