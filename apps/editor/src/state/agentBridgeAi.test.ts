import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('window', {
    innerWidth: 1280,
    innerHeight: 720,
    location: { origin: 'http://editor.test', protocol: 'http:', host: 'editor.test' },
  });
  vi.stubGlobal('document', { querySelector: () => null });
});

const sendAiChatTurn = vi.hoisted(() =>
  vi.fn(async (_turn: unknown, _signal: unknown, _onEvent: unknown): Promise<void> => undefined),
);
const ensureBridgeForAI = vi.hoisted(() => vi.fn());

vi.mock('../cloud/aiChatClient', () => ({
  sendAiChatTurn,
}));
vi.mock('../cloud/gatewaySocket', () => ({
  ensureBridgeForAI,
  getGatewayBridgeStatus: () => 'connected',
  onGatewayBridgeChange: () => () => undefined,
}));
vi.mock('./agentCapture', () => ({
  captureAgentPng: vi.fn(),
  measureAgentText: vi.fn(),
  renderAgentStripPng: vi.fn(),
}));
vi.mock('./ografCompatibility', () => ({ certifyExportArtifacts: vi.fn() }));

import { cancelAgentChat, sendAgentChat, useAgentChatStore } from './agentBridge';
import { useAgentReviewStore } from './agentReviewStore';
import { decideAgentProposal, startAiAssistantBridge } from './agentBridge';
import { useProjectStore } from './projectStore';
import { executeLiveAuthoring, getLiveAuthoringSnapshot } from '../cloud/liveAuthoring';

let scripted: Array<Record<string, unknown>> = [];
let captured: { turn: Record<string, unknown>; signal: AbortSignal } | null = null;

beforeEach(() => {
  scripted = [];
  captured = null;
  sendAiChatTurn.mockReset();
  ensureBridgeForAI.mockClear();
  sendAiChatTurn.mockImplementation(async (turn, signal, onEvent) => {
    captured = { turn: turn as Record<string, unknown>, signal: signal as AbortSignal };
    for (const event of scripted) (onEvent as (event: unknown) => void)(event);
  });
  useAgentChatStore.setState({
    configured: null,
    exclusive: false,
    externalAgentActive: false,
    provider: null,
    model: null,
    configMessage: null,
    entries: [],
    activeTurnId: null,
    activeTurnStartedAt: null,
    progress: null,
    pendingAssistantText: '',
    sessionUsage: { input: 0, output: 0, cacheRead: 0 },
    projectUsage: { input: 0, output: 0, cacheRead: 0 },
  });
  useAgentReviewStore.setState({ proposals: [], lastResolution: null });
});

describe('worker-driven AI seam (Fase 6B follow-up)', () => {
  it('sends the prompt to the worker with history, without localhost', () => {
    sendAgentChat('Muda o fundo para azul', [], []);
    expect(ensureBridgeForAI).toHaveBeenCalledTimes(1);
    expect(sendAiChatTurn).toHaveBeenCalledTimes(1);
    expect(captured?.turn.text).toBe('Muda o fundo para azul');
    expect(typeof captured?.turn.turnId).toBe('string');
    expect(captured?.turn.sessionId).toMatch(/^editor:/);
    expect(Array.isArray(captured?.turn.history)).toBe(true);
    const chat = useAgentChatStore.getState();
    expect(chat.activeTurnId).toBe(captured?.turn.turnId);
    expect(chat.entries.at(-1)).toMatchObject({ kind: 'user', text: 'Muda o fundo para azul' });
  });

  it('always sends through the worker after login (flags removidos)', () => {
    sendAgentChat('x', [], []);
    expect(sendAiChatTurn).toHaveBeenCalledTimes(1);
    expect(useAgentChatStore.getState().entries.length).toBeGreaterThan(0);
    expect(useAgentChatStore.getState().activeTurnId).not.toBeNull();
  });

  it('routes worker events into the existing reducers', () => {
    scripted = [
      { type: 'chat.config', turnId: 't', configured: true, provider: 'workers-ai', model: 'm' },
      { type: 'chat.text', turnId: 't', text: 'Feito.' },
      { type: 'chat.turn.end', turnId: 't', stopReason: 'done', usage: { input: 3, output: 1 } },
    ];
    sendAiChatTurn.mockImplementation(async (turn, _signal, onEvent) => {
      const id = (turn as Record<string, unknown>).turnId as string;
      for (const event of scripted) (onEvent as (event: unknown) => void)({ ...event, turnId: id });
    });
    sendAgentChat('oi', [], []);
    const chat = useAgentChatStore.getState();
    expect(chat.configured).toBe(true);
    expect(chat.provider).toBe('workers-ai');
    expect(chat.activeTurnId).toBeNull();
    expect(chat.entries.at(-1)).toMatchObject({ kind: 'assistant', text: 'Feito.' });
    expect(chat.sessionUsage).toMatchObject({ input: 3, output: 1 });
  });

  it('cancel aborts the worker turn and settles locally', () => {
    sendAgentChat('longo', [], []);
    expect(captured?.signal.aborted).toBe(false);
    cancelAgentChat();
    expect(captured?.signal.aborted).toBe(true);
    const chat = useAgentChatStore.getState();
    expect(chat.activeTurnId).toBeNull();
    expect(chat.progress?.message).toBe('Cancelled');
  });

  it('presents one pinned proposal and treats worker SSE as notification', async () => {
    const original = useProjectStore.getState().project;
    const result = await executeLiveAuthoring({
      expectedRevision: getLiveAuthoringSnapshot().revision,
      mode: 'propose',
      title: 'Muda o nome',
      operations: [{ type: 'set_project_metadata', name: 'Proposta' }],
    });
    if (!('proposalId' in result) || typeof result.proposalId !== 'string')
      throw new Error('Expected proposal');
    const id = result.proposalId;
    scripted = [
      {
        type: 'chat.proposal',
        proposalId: id,
        proposal: { operations: [{ type: 'set_project_metadata', name: 'Wrong' }] },
      },
    ];
    sendAiChatTurn.mockImplementation(async (turn, _signal, onEvent) => {
      for (const event of scripted)
        (onEvent as (event: unknown) => void)({
          ...event,
          turnId: (turn as Record<string, unknown>).turnId,
        });
    });
    sendAgentChat('propoe', [], []);
    const proposals = useAgentReviewStore.getState().proposals;
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ id, title: 'Muda o nome', valid: true });
    expect(proposals[0]?.project?.name).toBe('Proposta');
    expect(Date.parse(proposals[0]!.previewExpiresAt)).toBeGreaterThan(Date.now());
    expect(useProjectStore.getState().project).toBe(original);
    useAgentReviewStore.getState().update(id, { previewReady: true });
    decideAgentProposal(id, 'accept');
    expect(useProjectStore.getState().project.name).toBe('Proposta');
    expect(useAgentReviewStore.getState().lastResolution).toMatchObject({ status: 'accepted' });
    useProjectStore.setState({ project: original });
  });

  it('surfaces tool failures as chat errors instead of silent completion', () => {
    scripted = [
      {
        type: 'chat.tool',
        turnId: 't',
        callId: 'c1',
        name: 'ograf_apply_operations',
        summary: 'ograf_apply_operations',
        status: 'error',
        error:
          'ograf_apply_operations: unknown operation type "set_background_color". Valid types: set_project_metadata, ...',
      },
      { type: 'chat.turn.end', turnId: 't', stopReason: 'done', usage: {} },
    ];
    sendAiChatTurn.mockImplementation(async (turn, _signal, onEvent) => {
      const id = (turn as Record<string, unknown>).turnId as string;
      captured = { turn: turn as Record<string, unknown>, signal: _signal as AbortSignal };
      for (const event of scripted) (onEvent as (event: unknown) => void)({ ...event, turnId: id });
    });
    sendAgentChat('muda o fundo', [], []);
    const chat = useAgentChatStore.getState();
    expect(chat.activeTurnId).toBeNull();
    expect(chat.entries.map((entry) => entry.kind)).toEqual(['user', 'error']);
    expect(chat.entries.at(-1)).toMatchObject({
      kind: 'error',
      turnId: captured?.turn.turnId,
    });
    expect(chat.entries.at(-1)?.text).toContain('unknown operation type');
  });

  it('does not recreate a missing proposal from worker SSE operations', () => {
    scripted = [
      {
        type: 'chat.proposal',
        proposalId: 'missing',
        proposal: { operations: [{ type: 'set_project_metadata', name: 'Wrong' }] },
      },
    ];
    sendAiChatTurn.mockImplementation(async (turn, _signal, onEvent) => {
      for (const event of scripted)
        (onEvent as (event: unknown) => void)({
          ...event,
          turnId: (turn as Record<string, unknown>).turnId,
        });
    });
    sendAgentChat('propoe', [], []);
    expect(useAgentReviewStore.getState().proposals).toHaveLength(0);
    expect(useAgentChatStore.getState().entries.at(-1)?.text).toContain('no longer available');
  });

  it('rejects invalid proposals before they reach review', async () => {
    await expect(
      executeLiveAuthoring({
        expectedRevision: getLiveAuthoringSnapshot().revision,
        mode: 'propose',
        operations: [{ type: 'update_element', layerId: 'missing' }],
      }),
    ).rejects.toThrow();
    expect(useAgentReviewStore.getState().proposals).toHaveLength(0);
  });

  it('expires a pending proposal only after the project changes', async () => {
    startAiAssistantBridge();
    const original = useProjectStore.getState().project;
    const result = await executeLiveAuthoring({
      expectedRevision: getLiveAuthoringSnapshot().revision,
      mode: 'propose',
      operations: [{ type: 'set_project_metadata', name: 'Proposta' }],
    });
    if (!('proposalId' in result) || typeof result.proposalId !== 'string')
      throw new Error('Expected proposal');
    const id = result.proposalId;
    expect(useAgentReviewStore.getState().proposals[0]?.staleReason).toBeNull();
    useProjectStore.setState({ project: { ...original, name: original.name + ' edited' } });
    expect(useAgentReviewStore.getState().proposals[0]?.staleReason).toMatch(/regenerate/);
    decideAgentProposal(id, 'reject');
    useProjectStore.setState({ project: original });
  });
});
