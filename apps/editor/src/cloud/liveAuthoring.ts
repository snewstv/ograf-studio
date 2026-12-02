import { applyAuthoringOperations } from '@ograf-editor/authoring-core';
import {
  normalizeOperationSelectors,
  sentOperations,
} from '@ograf-editor/agent-tools/normalize-operations';
import { getTotalFrames } from '@ograf-editor/scene-model';
import { validateProject } from '@ograf-editor/validation';
import { authoringOperationSchema } from '@ograf-editor/agent-tools/schemas';
import { applyRemoteProjectUpdate } from '../state/historyStore';
import { useProjectStore } from '../state/projectStore';
import { useAgentReviewStore } from '../state/agentReviewStore';
import { useTimelineStore } from '../state/timelineStore';

type Projection = ReturnType<typeof applyAuthoringOperations>;
type PendingProposal = {
  id: string;
  baseRevision: number;
  projection: Projection;
  reason: string;
  expiresAt: number;
};
let revision = import.meta.hot?.data.liveAuthoringRevision ?? 0;
let pending: PendingProposal | undefined;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
function clearPending() {
  const previous = pending;
  pending = undefined;
  clearTimeout(expiryTimer);
  expiryTimer = undefined;
  return previous;
}

const unsubscribeProject = useProjectStore.subscribe((state, previous) => {
  if (
    state.project === previous.project &&
    state.activeCompositionId === previous.activeCompositionId
  )
    return;
  revision += 1;
  if (!pending) return;
  const id = pending.id;
  clearPending();
  useAgentReviewStore.getState().update(id, {
    staleReason: 'The template changed. Ask the assistant to regenerate this proposal.',
    previewReady: false,
  });
});
const unsubscribeReview = useAgentReviewStore.subscribe((state) => {
  if (!pending) return;
  const proposal = state.proposals.find((item) => item.id === pending?.id);
  if (!proposal || proposal.staleReason) clearPending();
});
if (import.meta.hot) {
  import.meta.hot.dispose((data) => {
    data.liveAuthoringRevision = revision;
    if (pending)
      useAgentReviewStore.getState().update(pending.id, {
        staleReason: 'The editor reloaded. Ask the assistant to regenerate this proposal.',
        previewReady: false,
      });
    clearPending();
    unsubscribeProject();
    unsubscribeReview();
  });
}

export function getLiveAuthoringSnapshot() {
  const { project, activeCompositionId } = useProjectStore.getState();
  return { project, activeCompositionId, revision };
}

export function hasLiveAuthoringProposal(id: string): boolean {
  return useAgentReviewStore
    .getState()
    .proposals.some((item) => item.id === id && item.owner === 'live');
}

export function decideLiveAuthoringProposal(id: string, decision: 'accept' | 'reject'): void {
  const store = useAgentReviewStore.getState();
  if (decision === 'reject') {
    if (pending?.id === id) clearPending();
    store.resolve(id, { status: 'rejected', message: 'Proposal rejected.' });
    return;
  }
  const current = pending;
  if (!current || current.id !== id) throw new Error('Proposal is no longer available.');
  if (Date.now() >= current.expiresAt) {
    clearPending();
    store.update(id, {
      deciding: null,
      staleReason: 'This proposal expired. Ask the assistant to regenerate it.',
    });
    throw new Error('Proposal expired.');
  }
  if (revision !== current.baseRevision) {
    clearPending();
    store.update(id, {
      deciding: null,
      staleReason: 'The template changed. Ask the assistant to regenerate this proposal.',
    });
    throw new Error(`Revision conflict: expected ${current.baseRevision}, current ${revision}.`);
  }
  clearPending();
  applyRemoteProjectUpdate(current.projection.project, {
    source: 'agent',
    documentContext: 'current',
    reason: current.reason,
    summary: {
      operationCount: current.projection.summary.operationCount,
      operationTypes: current.projection.summary.operationTypes,
    },
  });
  store.resolve(id, {
    status: 'accepted',
    message: `Agent: ${current.projection.summary.operationCount} changes applied.`,
  });
}

function ignoredField(input: unknown, output: unknown, path: string[] = []): string[] | undefined {
  if (!input || typeof input !== 'object' || !output || typeof output !== 'object') return;
  if (Array.isArray(input)) {
    if (!Array.isArray(output)) return;
    for (let index = 0; index < input.length; index++) {
      const nested = ignoredField(input[index], output[index], [...path, String(index)]);
      if (nested) return nested;
    }
    return;
  }
  for (const [key, value] of Object.entries(input)) {
    const next = [...path, key];
    if (!Object.hasOwn(output, key)) return next;
    const nested = ignoredField(value, Reflect.get(output, key), next);
    if (nested) return nested;
  }
}

function invalidFieldMessage(index: number, path: string[], operation: unknown): string {
  const field = path.join('.') || 'type';
  const type =
    operation && typeof operation === 'object' && 'type' in operation ? operation.type : undefined;
  const suggestion =
    type === 'set_project_metadata' && field === 'title'
      ? ' Use name.'
      : type === 'update_transform' && field === 'patch.left'
        ? ' Use patch.x.'
        : ' Check the supported operation fields.';
  return `Operation ${index}: invalid or unsupported field ${field}.${suggestion}`;
}

function parseOperation(operation: unknown, index: number) {
  const result = authoringOperationSchema.safeParse(operation);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = (issue?.path ?? []).map(String);
    if (issue?.code === 'unrecognized_keys' && issue.keys.length) path.push(issue.keys[0]!);
    if (issue?.code === 'invalid_value' && path.at(-1) === 'kind')
      throw new Error(
        `Operation ${index}: invalid layer kind. Choose one of ${issue.values.join(', ')}.`,
      );
    throw new Error(invalidFieldMessage(index, path, operation));
  }
  const lost = ignoredField(operation, result.data);
  if (lost) throw new Error(invalidFieldMessage(index, lost, operation));
  return result.data;
}

export async function executeLiveAuthoring(args: Record<string, unknown>) {
  const snapshot = getLiveAuthoringSnapshot();
  const expectedRevision = args.expectedRevision;
  if (
    typeof expectedRevision !== 'number' ||
    !Number.isInteger(expectedRevision) ||
    expectedRevision < 0
  )
    throw new Error('ograf_apply_operations requires an integer expectedRevision >= 0.');
  if (expectedRevision !== snapshot.revision)
    throw new Error(
      `Revision conflict: expected ${expectedRevision}, current ${snapshot.revision}.`,
    );
  if (!Array.isArray(args.operations) || args.operations.length === 0)
    throw new Error('ograf_apply_operations requires a non-empty operations array.');
  const mode = args.mode ?? 'apply';
  if (mode !== 'apply' && mode !== 'dry-run' && mode !== 'preview' && mode !== 'propose')
    throw new Error(`Unknown authoring mode: ${String(mode)}.`);
  const defaultCompositionId =
    (args.compositionId as string | undefined) ?? snapshot.activeCompositionId;
  if (!snapshot.project.compositions.some((composition) => composition.id === defaultCompositionId))
    throw new Error(`Composition not found: ${defaultCompositionId}`);
  const parsed = args.operations.map(parseOperation);
  const operations = normalizeOperationSelectors(snapshot.project, parsed, defaultCompositionId);
  const projection = applyAuthoringOperations(snapshot.project, operations);
  const validation = validateProject(projection.project);
  if (!validation.valid)
    throw new Error(`Project validation failed: ${validation.errors.join('; ')}`);
  const results = projection.summary.generatedIds.map((generated) => {
    const source = sentOperations.get(operations[generated.operationIndex]!);
    return {
      ...generated,
      index: source?.index ?? generated.operationIndex,
      type: source?.type ?? operations[generated.operationIndex]?.type,
    };
  });
  const common = {
    revision: snapshot.revision,
    previousRevision: snapshot.revision,
    summary: projection.summary,
    results,
    validation,
    operationCount: projection.summary.operationCount,
    operationTypes: projection.summary.operationTypes,
    warnings: projection.summary.warnings,
  };
  if (mode === 'dry-run') return { ...common, mode, dryRun: true, applied: false };
  const affected = projection.summary.affectedCompositionIds;
  const visual = mode === 'preview' || mode === 'propose';
  if (visual && affected.length > 1 && args.compositionId === undefined)
    throw new Error(
      'For a batch affecting multiple compositions, supply compositionId to select the preview.',
    );
  const compositionId =
    (args.compositionId as string | undefined) ?? affected[0] ?? defaultCompositionId;
  if (visual && affected.length && !affected.includes(compositionId))
    throw new Error('Select a composition affected by the batch for the preview.');
  const frame =
    (args.frame as number | undefined) ??
    (compositionId === snapshot.activeCompositionId ? useTimelineStore.getState().currentFrame : 0);
  if (visual && args.frame !== undefined) {
    const composition = projection.project.compositions.find(
      (candidate) => candidate.id === compositionId,
    )!;
    if (frame > getTotalFrames(composition))
      throw new Error(`Frame ${frame} is outside the projected composition.`);
  }
  if (mode === 'preview') {
    const { captureAgentPng } = await import('../state/agentCapture');
    const capture = await captureAgentPng({
      target: 'composition',
      project: projection.project,
      compositionId,
      frame,
      maxDimension: 900,
      matte: 'transparent',
    });
    return { ...common, mode, compositionId, frame, applied: false, capture };
  }
  const reason = typeof args.reason === 'string' && args.reason ? args.reason : 'AI Assistant';
  if (mode === 'propose') {
    const id = crypto.randomUUID();
    const title = typeof args.title === 'string' && args.title ? args.title : 'Proposed changes';
    const expiresAt = Date.now() + 3600000;
    if (pending)
      useAgentReviewStore.getState().update(pending.id, {
        staleReason: 'A newer proposal replaced this one.',
        previewReady: false,
      });
    clearPending();
    pending = { id, baseRevision: snapshot.revision, projection, reason, expiresAt };
    expiryTimer = setTimeout(
      () => {
        if (pending?.id !== id) return;
        clearPending();
        useAgentReviewStore.getState().update(id, {
          staleReason: 'This proposal expired. Ask the assistant to regenerate it.',
          previewReady: false,
        });
      },
      Math.max(0, expiresAt - Date.now()),
    );
    useTimelineStore.getState().controller?.pause();
    useTimelineStore.getState().setPreviewLoopLayerId(null);
    useAgentReviewStore.getState().present(
      {
        id,
        owner: 'live',
        title,
        description: typeof args.description === 'string' ? args.description : '',
        sessionId: `editor:${snapshot.project.id}`,
        baseRevision: snapshot.revision,
        operationTypes: projection.summary.operationTypes,
        operationCount: projection.summary.operationCount,
        previewUrl: '',
        previewExpiresAt: new Date(expiresAt).toISOString(),
        render: 'frame',
        frames: [frame],
        valid: true,
        warnings: [...validation.warnings, ...projection.summary.warnings],
        project: projection.project,
        compositionId,
      },
      snapshot.project,
    );
    return { ...common, mode: 'proposal', proposalId: id, compositionId, frame, applied: false };
  }
  applyRemoteProjectUpdate(projection.project, {
    source: 'agent',
    documentContext: 'current',
    reason,
    summary: {
      operationCount: projection.summary.operationCount,
      operationTypes: projection.summary.operationTypes,
    },
  });
  const current = getLiveAuthoringSnapshot();
  const changed = current.revision !== snapshot.revision;
  return { ...common, mode, revision: current.revision, applied: changed, changed };
}
