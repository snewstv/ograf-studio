import { afterEach, describe, expect, it, vi } from 'vitest';
import { useProjectStore } from '../state/projectStore';
import { getHistorySnapshot, undo } from '../state/historyStore';
import {
  disposeWebMCPTools,
  isWebMCPAvailable,
  registerWebMCPTools,
  WEBMCP_TOOL_NAMES,
} from './webmcpHost';

type Tool = {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  annotations: { readOnlyHint: boolean };
  execute: (input: unknown) => Promise<any>;
};
function install(registerTool: (tool: Tool, options: { signal: AbortSignal }) => unknown) {
  vi.stubGlobal('document', { modelContext: { registerTool } });
}
afterEach(() => {
  disposeWebMCPTools();
  vi.unstubAllGlobals();
  while (getHistorySnapshot().canUndo) undo();
});
describe('native WebMCP registration', () => {
  it('does nothing when unsupported', async () => {
    vi.stubGlobal('document', {});
    expect(isWebMCPAvailable()).toBe(false);
    expect(await registerWebMCPTools()).toEqual([]);
    vi.stubGlobal('document', { modelContext: {} });
    expect(isWebMCPAvailable()).toBe(false);
    expect(await registerWebMCPTools()).toEqual([]);
  });
  it('registers once, executes callbacks, validates inputs and unregisters', async () => {
    const tools: Tool[] = [];
    const signals: AbortSignal[] = [];
    const register = vi.fn((tool: Tool, options: { signal: AbortSignal }) => {
      tools.push(tool);
      signals.push(options.signal);
    });
    install(register);
    const [first, second] = await Promise.all([registerWebMCPTools(), registerWebMCPTools()]);
    expect(first).toEqual([...WEBMCP_TOOL_NAMES]);
    expect(second).toEqual(first);
    expect(register).toHaveBeenCalledTimes(14);
    const capabilities = tools.find((tool) => tool.name === 'ograf_get_capabilities')!;
    expect(await capabilities.execute({})).toMatchObject({ tools: [...WEBMCP_TOOL_NAMES] });
    await expect(capabilities.execute(null)).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/object/),
    });
    await expect(capabilities.execute([])).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/object/),
    });
    await expect(capabilities.execute(Object.create({ frame: -1 }))).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/plain object/),
    });
    await expect(capabilities.execute({ sections: 3 })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/sections/),
    });
    const apply = tools.find((tool) => tool.name === 'ograf_apply_operations')!;
    expect(apply.annotations.readOnlyHint).toBe(false);
    expect(apply.inputSchema.properties.mode.enum).toContain('propose');
    await expect(apply.execute({ operations: [] })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/expectedRevision/),
    });
    const getProject = tools.find((tool) => tool.name === 'ograf_get_project')!;
    const original = await getProject.execute({ include: ['metadata'], tracks: 'none' });
    const applied = await apply.execute({
      expectedRevision: original.revision,
      operations: [{ type: 'set_project_metadata', name: 'Native test' }],
    });
    expect(applied.revision).toBeGreaterThan(original.revision);
    expect(useProjectStore.getState().project.name).toBe('Native test');
    await expect(
      apply.execute({
        expectedRevision: original.revision,
        operations: [{ type: 'set_project_metadata', name: 'Stale name' }],
      }),
    ).resolves.toMatchObject({ isError: true, error: expect.stringMatching(/revision conflict/i) });
    await tools.find((tool) => tool.name === 'ograf_undo')!.execute({});
    expect(useProjectStore.getState().project.name).toBe(original.project.name);
    const query = tools.find((tool) => tool.name === 'ograf_query_scene')!;
    expect(await query.execute({ nameContains: 'nonexistent name' })).toMatchObject({
      layers: [],
      matched: 0,
    });
    const inspect = tools.find((tool) => tool.name === 'ograf_inspect_scene')!;
    await expect(inspect.execute({ layerId: 'nonexistent id' })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/layer not found/i),
    });
    expect(
      (await capabilities.execute({ operationTypes: ['update_element'] })).operationSchemas
        .update_element.properties,
    ).toHaveProperty('patch');
    const capture = tools.find((tool) => tool.name === 'ograf_capture')!;
    expect(capture.inputSchema.properties.maxDimension.maximum).toBe(1024);
    await expect(capture.execute({ maxDimension: 1025 })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/maximum/),
    });
    await expect(capture.execute({ maxDimension: 63 })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/minimum/),
    });
    await expect(capture.execute({ maxDimension: Infinity })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/type/),
    });
    const strip = tools.find((tool) => tool.name === 'ograf_render_strip')!;
    await expect(strip.execute({ frames: [] })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/too few/),
    });
    await expect(strip.execute({ frames: [0, 'bad'] })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/frames\[1\]/),
    });
    const measure = tools.find((tool) => tool.name === 'ograf_measure_text')!;
    expect(measure.inputSchema.required).toContain('layerId');
    await expect(measure.execute({ text: 'hello' })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/layerId.*required/),
    });
    await expect(apply.execute({ expectedRevision: 0, operations: [{}] })).resolves.toMatchObject({
      isError: true,
      error: expect.stringMatching(/type.*required/),
    });
    disposeWebMCPTools();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    await registerWebMCPTools();
    expect(register).toHaveBeenCalledTimes(28);
  });
  it('aborts a pending registration without emitting a success event', async () => {
    let finish!: () => void;
    let signal!: AbortSignal;
    const dispatch = vi.fn();
    vi.stubGlobal('window', { dispatchEvent: dispatch });
    install((_tool, options) => {
      signal = options.signal;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const pending = registerWebMCPTools();
    disposeWebMCPTools();
    expect(signal.aborted).toBe(true);
    finish();
    expect(await pending).toEqual([]);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it.each(['sync', 'async'])('rolls back and retries after %s failure', async (kind) => {
    let fail = true;
    const signals: AbortSignal[] = [];
    install((tool, options) => {
      signals.push(options.signal);
      if (fail && tool.name === 'ograf_query_scene') {
        fail = false;
        if (kind === 'sync') throw new Error('private');
        return Promise.reject(new Error('private'));
      }
    });
    await expect(registerWebMCPTools()).rejects.toThrow(
      'Could not register WebMCP tool ograf_query_scene.',
    );
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(await registerWebMCPTools()).toHaveLength(14);
  });
});
