import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLiveAuthoringSnapshot, decideLiveAuthoringProposal } from './liveAuthoring';
import { useAgentReviewStore } from '../state/agentReviewStore';

const capture = vi.hoisted(() =>
  vi.fn(async (request: { project: { name: string } }) => ({
    mimeType: 'image/png',
    data: request.project.name,
  })),
);
vi.mock('../state/agentCapture', () => ({ captureAgentPng: capture }));
import { useSelectionStore } from '../state/selectionStore';
import { useProjectStore } from '../state/projectStore';
import { getHistorySnapshot, undo } from '../state/historyStore';
import { webmcpFallbackBridge, type WebMCPToolName } from './webmcpHost';

async function applyMode(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  return (await webmcpFallbackBridge.executeTool(
    'ograf_apply_operations' as WebMCPToolName,
    args,
  )) as Record<string, unknown>;
}

describe('webmcp apply-direct (OG-093)', () => {
  beforeEach(() => {
    // Revert any applied steps so each test starts from a clean project.
    // (Redo is left alone: reapplying it would dirty the project again.)
    while (getHistorySnapshot().canUndo) undo();
  });

  it('mode=apply validates and mutates the live project, undo reverts', async () => {
    const before = useProjectStore.getState().project.name;
    const result = await applyMode({
      operations: [{ type: 'set_project_metadata', name: 'Via worker' }],
      expectedRevision: getLiveAuthoringSnapshot().revision,
      mode: 'apply',
    });
    expect(result).toMatchObject({ mode: 'apply', applied: true, operationCount: 1 });
    expect(result.operationTypes).toEqual(['set_project_metadata']);
    expect(useProjectStore.getState().project.name).toBe('Via worker');
    expect(getHistorySnapshot().canUndo).toBe(true);
    undo();
    expect(useProjectStore.getState().project.name).toBe(before);
  });

  it('undoes the project batch even when the selection was cleared or the document ID was edited', async () => {
    const before = getLiveAuthoringSnapshot();
    const result = await applyMode({
      expectedRevision: before.revision,
      operations: [
        { type: 'add_layer', name: 'Selection', kind: 'text' },
        { type: 'set_project_metadata', id: crypto.randomUUID() },
      ],
    });
    expect(result.applied).toBe(true);
    const layer = getLiveAuthoringSnapshot().project.compositions[0]!.layers.at(-1)!;
    useSelectionStore.getState().select(layer.id);
    useSelectionStore.getState().deselectAll();
    expect(await webmcpFallbackBridge.executeTool('ograf_undo')).toMatchObject({ applied: true });
    expect(getLiveAuthoringSnapshot().project).toEqual(before.project);
  });

  it('renders and proposes edits in the targeted composition and disambiguates a multi-composition preview', async () => {
    const original = getLiveAuthoringSnapshot();
    const other = {
      ...structuredClone(original.project.compositions[0]!),
      id: 'second-composition',
      name: 'Second',
    };
    useProjectStore.setState({
      project: { ...original.project, compositions: [...original.project.compositions, other] },
    });
    try {
      const revision = getLiveAuthoringSnapshot().revision;
      const operation = { type: 'add_layer', kind: 'rectangle', compositionId: other.id };
      const args = { expectedRevision: revision, operations: [operation] };
      const preview = await applyMode({ ...args, mode: 'preview' });
      expect(preview.compositionId).toBe(other.id);
      expect(capture).toHaveBeenCalledWith(
        expect.objectContaining({ compositionId: other.id, frame: 0 }),
      );
      const proposal = await applyMode({ ...args, mode: 'propose' });
      expect(
        useAgentReviewStore.getState().proposals.find((item) => item.id === proposal.proposalId)
          ?.compositionId,
      ).toBe(other.id);
      decideLiveAuthoringProposal(String(proposal.proposalId), 'reject');
      const multi = {
        ...args,
        operations: [operation, { ...operation, compositionId: original.activeCompositionId }],
        mode: 'preview',
      };
      await expect(applyMode(multi)).rejects.toThrow(/multiple compositions/);
      expect((await applyMode({ ...multi, compositionId: other.id })).compositionId).toBe(other.id);
    } finally {
      useProjectStore.setState({ project: original.project });
    }
  });

  it('dry-run and preview leave the project unchanged, while propose opens review', async () => {
    const before = getLiveAuthoringSnapshot();
    const operations = [{ type: 'set_project_metadata', name: 'Projected name' }];
    const dry = await applyMode({ operations, expectedRevision: before.revision, mode: 'dry-run' });
    expect(dry).toMatchObject({ mode: 'dry-run', applied: false, revision: before.revision });
    expect(useAgentReviewStore.getState().proposals).toHaveLength(0);
    const preview = await applyMode({
      operations,
      expectedRevision: before.revision,
      mode: 'preview',
    });
    expect(preview).toMatchObject({
      mode: 'preview',
      applied: false,
      capture: { data: 'Projected name' },
    });
    expect(capture).toHaveBeenCalledWith(
      expect.objectContaining({ project: expect.objectContaining({ name: 'Projected name' }) }),
    );
    const proposal = await applyMode({
      operations,
      expectedRevision: before.revision,
      mode: 'propose',
    });
    expect(proposal).toMatchObject({
      mode: 'proposal',
      applied: false,
      proposalId: expect.any(String),
    });
    expect(
      useAgentReviewStore.getState().proposals.find((item) => item.id === proposal.proposalId)
        ?.project?.name,
    ).toBe('Projected name');
    expect(getLiveAuthoringSnapshot()).toEqual(before);
    decideLiveAuthoringProposal(String(proposal.proposalId), 'reject');
  });

  it('rejects a stale revision without changing the project', async () => {
    const before = getLiveAuthoringSnapshot();
    await applyMode({
      operations: [{ type: 'set_project_metadata', name: 'First' }],
      expectedRevision: before.revision,
    });
    await expect(
      applyMode({
        operations: [{ type: 'set_project_metadata', name: 'Stale' }],
        expectedRevision: before.revision,
      }),
    ).rejects.toThrow(/Revision conflict/);
    expect(useProjectStore.getState().project.name).toBe('First');
    undo();
  });

  it('rejects empty batches, bad revisions and unknown operations', async () => {
    await expect(
      applyMode({ operations: [], expectedRevision: getLiveAuthoringSnapshot().revision }),
    ).rejects.toThrow('non-empty');
    await expect(
      applyMode({
        operations: [{ type: 'set_project_metadata', name: 'x' }],
        expectedRevision: -1,
      }),
    ).rejects.toThrow('expectedRevision');
    await expect(
      applyMode({
        // Known shape, unknown layer selector: normalization must fail loud.
        operations: [{ type: 'set_project_metadata', layerName: 'camada-fantasma-xyz' }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      }),
    ).rejects.toThrow();
    expect(getHistorySnapshot().canUndo).toBe(false);
  });

  it('rejects hallucinated operation types instead of silently no-oping', async () => {
    await expect(
      applyMode({
        operations: [{ type: 'set_background_color', color: '#ff0000' }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      }),
    ).rejects.toThrow();
    // Nothing was applied and nothing entered the undo stack.
    expect(getHistorySnapshot().canUndo).toBe(false);
  });

  it('rejects batches with missing nested objects legibly, without engine TypeErrors', async () => {
    await applyMode({
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Card' }],
      expectedRevision: getLiveAuthoringSnapshot().revision,
      mode: 'apply',
    });
    const layers = useProjectStore.getState().project.compositions[0]!.layers;
    const layerId = layers[layers.length - 1]!.id;
    // Valid type but no `patch`: the preview/apply chain must name the
    // missing object instead of leaking `Cannot read properties ... 'type'`.
    await expect(
      applyMode({
        operations: [{ type: 'update_element', layerId }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      }),
    ).rejects.toThrow(/patch/i);
    await expect(
      applyMode({
        operations: 'nope',
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      }),
    ).rejects.toThrow(/operations.*array|operations.*type/);
    await expect(
      applyMode({ expectedRevision: getLiveAuthoringSnapshot().revision, operations: [null] }),
    ).rejects.toThrow(/operations\[0\]/);
    // Nothing extra entered the undo stack beyond the Card layer.
    undo();
    expect(getHistorySnapshot().canUndo).toBe(false);
  });

  it('propose mode validates the batch so the worker can retry within the turn', async () => {
    await applyMode({
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'CardP' }],
      expectedRevision: getLiveAuthoringSnapshot().revision,
      mode: 'apply',
    });
    const layers = useProjectStore.getState().project.compositions[0]!.layers;
    const layerId = layers[layers.length - 1]!.id;
    // Broken batches must fail here as tool errors (fed back to the model),
    // never as proposals that die later in the preview with no retry.
    await expect(
      applyMode({
        operations: [{ type: 'update_element', layerId }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'propose',
      }),
    ).rejects.toThrow(/patch/i);
    expect(getHistorySnapshot().canUndo).toBe(true);
    undo();
    expect(getHistorySnapshot().canUndo).toBe(false);
  });

  describe('sample_tracks returns real values (Fase 6B gap)', () => {
    interface SampleResult {
      compositionId: string;
      frames: number[];
      layers: Array<{
        layerId: string;
        name: string;
        kind: string;
        samples: Record<string, number[]>;
        keyframes: Record<string, Array<{ frame: number; value: number; easing: string }>>;
      }>;
    }
    async function sampleTracks(args: Record<string, unknown>): Promise<SampleResult> {
      return (await webmcpFallbackBridge.executeTool(
        'ograf_sample_tracks' as WebMCPToolName,
        args,
      )) as SampleResult;
    }
    it('samples interpolated values plus authored keyframes, never the stub', async () => {
      await applyMode({
        operations: [{ type: 'add_layer', kind: 'rectangle', name: 'SampleMe' }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      });
      try {
        const result = await sampleTracks({ frames: [0, 12] });
        expect(result.compositionId).toEqual(expect.any(String));
        expect(result.frames).toEqual([0, 12]);
        expect(result.layers.length).toBeGreaterThan(0);
        expect(result).not.toHaveProperty('tracks');
        const first = result.layers[0]!;
        const properties = Object.keys(first.samples);
        expect(properties.length).toBeGreaterThan(0);
        for (const property of properties) {
          expect(first.samples[property]).toHaveLength(2);
          for (const value of first.samples[property]!) expect(typeof value).toBe('number');
          for (const keyframe of first.keyframes[property] ?? []) {
            expect(typeof keyframe.frame).toBe('number');
            expect(typeof keyframe.value).toBe('number');
            expect(typeof keyframe.easing).toBe('string');
          }
        }
      } finally {
        undo();
      }
    });
    it('filters by layerId and fails loud on unknown layers', async () => {
      await applyMode({
        operations: [{ type: 'add_layer', kind: 'rectangle', name: 'SampleOne' }],
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'apply',
      });
      try {
        const all = await sampleTracks({ frames: [0] });
        const layerId = all.layers[0]!.layerId;
        const one = await sampleTracks({ layerId, frames: [0] });
        expect(one.layers.map((layer) => layer.layerId)).toEqual([layerId]);
        await expect(sampleTracks({ layerId: 'camada-fantasma-xyz', frames: [0] })).rejects.toThrow(
          /Layer not found/,
        );
      } finally {
        undo();
      }
    });
    it('defaults to lifecycle frames when frames are omitted', async () => {
      const result = await sampleTracks({});
      expect(result.frames.length).toBeGreaterThan(0);
    });
  });
});
