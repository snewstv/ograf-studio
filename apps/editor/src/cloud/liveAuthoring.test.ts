import { describe, expect, it } from 'vitest';
import { useProjectStore } from '../state/projectStore';
import { useAgentReviewStore } from '../state/agentReviewStore';
import { getHistorySnapshot, undo } from '../state/historyStore';
import {
  decideLiveAuthoringProposal,
  executeLiveAuthoring,
  getLiveAuthoringSnapshot,
} from './liveAuthoring';

describe('live authoring', () => {
  it('rejects discarded fields and keeps the whole batch unchanged', async () => {
    const before = getLiveAuthoringSnapshot();
    for (const operations of [
      [{ type: 'set_project_metadata', title: 'Wrong' }],
      [{ type: 'set_project_metadata', name: 'Valid', title: 'Wrong' }],
      [
        { type: 'set_project_metadata', name: 'Valid' },
        { type: 'update_transform', layerName: 'Card', patch: { x: 5, left: 12 } },
      ],
    ]) {
      const expected =
        operations.length === 2
          ? /Operation 1:.*patch\.left.*patch\.x/
          : /Operation 0:.*title.*name/;
      await expect(
        executeLiveAuthoring({ expectedRevision: before.revision, operations }),
      ).rejects.toThrow(expected);
      expect(getLiveAuthoringSnapshot()).toEqual(before);
    }
  });

  it('accepts declared selectors and open element patches', async () => {
    const before = getLiveAuthoringSnapshot();
    const result = await executeLiveAuthoring({
      expectedRevision: before.revision,
      mode: 'dry-run',
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'Card' },
        { type: 'update_transform', layerName: 'Card', patch: { x: 12 } },
        { type: 'update_element', layerName: 'Card', patch: { pluginCustomValue: 'preserved' } },
      ],
    });
    expect(result).toMatchObject({ mode: 'dry-run', applied: false });
    expect(getLiveAuthoringSnapshot()).toEqual(before);
  });

  it('does not add history or advance revision when project name is already set', async () => {
    const before = getLiveAuthoringSnapshot();
    const history = getHistorySnapshot();
    const result = await executeLiveAuthoring({
      expectedRevision: before.revision,
      operations: [{ type: 'set_project_metadata', name: before.project.name }],
    });
    expect(result).toMatchObject({ applied: false, changed: false, revision: before.revision });
    expect(getLiveAuthoringSnapshot()).toEqual(before);
    expect(getHistorySnapshot()).toBe(history);
  });

  it('checks revisions across edits and undo and dry-run does not mutate or propose', async () => {
    const before = getLiveAuthoringSnapshot();
    const reviewCount = useAgentReviewStore.getState().proposals.length;
    const result = await executeLiveAuthoring({
      expectedRevision: before.revision,
      mode: 'dry-run',
      operations: [{ type: 'set_project_metadata', name: 'Dry run' }],
    });
    expect(result).toMatchObject({ mode: 'dry-run', applied: false, revision: before.revision });
    expect(getLiveAuthoringSnapshot()).toEqual(before);
    expect(useAgentReviewStore.getState().proposals).toHaveLength(reviewCount);
    await executeLiveAuthoring({
      expectedRevision: before.revision,
      operations: [{ type: 'set_project_metadata', name: 'New name' }],
    });
    const applied = getLiveAuthoringSnapshot();
    expect(applied.project.name).toBe('New name');
    expect(applied.revision).toBeGreaterThan(before.revision);
    await expect(
      executeLiveAuthoring({
        expectedRevision: before.revision,
        operations: [{ type: 'set_project_metadata', name: 'Stale' }],
      }),
    ).rejects.toThrow(/Revision conflict/);
    undo();
    expect(getLiveAuthoringSnapshot().project.name).toBe(before.project.name);
    expect(getLiveAuthoringSnapshot().revision).toBeGreaterThan(applied.revision);
  });

  it('applies the exact projected IDs and expires proposals when the project drifts', async () => {
    const before = getLiveAuthoringSnapshot();
    const result = await executeLiveAuthoring({
      expectedRevision: before.revision,
      mode: 'propose',
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Proposed layer' }],
    });
    if (!('proposalId' in result) || typeof result.proposalId !== 'string')
      throw new Error('Expected a proposal');
    const id = result.proposalId;
    const proposal = useAgentReviewStore.getState().proposals.find((item) => item.id === id)!;
    const projectedLayer = proposal
      .project!.compositions.find((item) => item.id === before.activeCompositionId)!
      .layers.find((layer) => layer.name === 'Proposed layer')!;
    expect(useProjectStore.getState().project).toBe(before.project);
    decideLiveAuthoringProposal(id, 'accept');
    const appliedLayer = useProjectStore
      .getState()
      .project.compositions.find((item) => item.id === before.activeCompositionId)!
      .layers.find((layer) => layer.name === 'Proposed layer');
    expect(appliedLayer?.id).toBe(projectedLayer.id);
    undo();

    const next = getLiveAuthoringSnapshot();
    const stale = await executeLiveAuthoring({
      expectedRevision: next.revision,
      mode: 'propose',
      operations: [{ type: 'set_project_metadata', name: 'Proposal' }],
    });
    if (!('proposalId' in stale) || typeof stale.proposalId !== 'string')
      throw new Error('Expected a proposal');
    useProjectStore.getState().setProjectMeta({ name: 'Manual edit' });
    expect(() => decideLiveAuthoringProposal(stale.proposalId, 'accept')).toThrow(
      /no longer available/,
    );
    expect(useProjectStore.getState().project.name).toBe('Manual edit');
    decideLiveAuthoringProposal(stale.proposalId, 'reject');
    undo();
  });
  it('releases replaced and dismissed local proposals without invalidating independent reviews', async () => {
    const before = getLiveAuthoringSnapshot();
    const review = useAgentReviewStore.getState();
    review.present(
      {
        id: 'independent',
        title: 'Independent',
        description: '',
        sessionId: 'legacy',
        baseRevision: 0,
        operationTypes: [],
        operationCount: 0,
        previewUrl: '',
        previewExpiresAt: new Date(Date.now() + 60000).toISOString(),
        render: 'frame',
        frames: [0],
        valid: true,
        warnings: [],
      },
      before.project,
    );
    const first = await executeLiveAuthoring({
      expectedRevision: before.revision,
      mode: 'propose',
      operations: [{ type: 'set_project_metadata', name: 'First' }],
    });
    if (!('proposalId' in first) || typeof first.proposalId !== 'string')
      throw new Error('Expected proposal');
    const second = await executeLiveAuthoring({
      expectedRevision: before.revision,
      mode: 'propose',
      operations: [{ type: 'set_project_metadata', name: 'Second' }],
    });
    if (!('proposalId' in second) || typeof second.proposalId !== 'string')
      throw new Error('Expected proposal');
    expect(
      useAgentReviewStore.getState().proposals.find((item) => item.id === first.proposalId)
        ?.staleReason,
    ).toMatch(/replaced/);
    expect(() => decideLiveAuthoringProposal(first.proposalId, 'accept')).toThrow(
      /no longer available/,
    );
    useAgentReviewStore.getState().resolve(second.proposalId, { status: 'dismissed', message: '' });
    expect(() => decideLiveAuthoringProposal(second.proposalId, 'accept')).toThrow(
      /no longer available/,
    );
    useProjectStore.setState({ project: { ...before.project, name: 'Changed' } });
    expect(
      useAgentReviewStore.getState().proposals.find((item) => item.id === 'independent')
        ?.staleReason,
    ).toBeNull();
    useProjectStore.setState({ project: before.project });
    useAgentReviewStore.getState().resolve('independent', { status: 'dismissed', message: '' });
    useAgentReviewStore.getState().resolve(first.proposalId, { status: 'dismissed', message: '' });
  });
});
