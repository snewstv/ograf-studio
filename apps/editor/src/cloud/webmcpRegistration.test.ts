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
    await expect(capabilities.execute(null)).rejects.toThrow(/object/);
    await expect(capabilities.execute([])).rejects.toThrow(/object/);
    await expect(capabilities.execute(Object.create({ frame: -1 }))).rejects.toThrow(
      /plain object/,
    );
    await expect(capabilities.execute({ sections: 3 })).rejects.toThrow(/sections/);
    const apply = tools.find((tool) => tool.name === 'ograf_apply_operations')!;
    expect(apply.annotations.readOnlyHint).toBe(false);
    expect(apply.inputSchema.properties.mode.enum).toEqual(['apply']);
    expect(apply.description).toContain('not checked');
    await expect(
      apply.execute({ mode: 'propose', expectedRevision: 0, operations: [] }),
    ).rejects.toThrow(/only apply/);
    await expect(apply.execute({ operations: [] })).rejects.toThrow(/expectedRevision/);
    const original = useProjectStore.getState().project.name;
    await apply.execute({
      expectedRevision: 0,
      operations: [{ type: 'set_project_metadata', name: 'Native test' }],
    });
    expect(useProjectStore.getState().project.name).toBe('Native test');
    await tools.find((tool) => tool.name === 'ograf_undo')!.execute({});
    expect(useProjectStore.getState().project.name).toBe(original);
    expect(tools.find((tool) => tool.name === 'ograf_query_scene')!.description).toContain(
      'not filtered',
    );
    for (const [name, args] of [
      ['ograf_get_project', { include: ['shaders'] }],
      ['ograf_query_scene', { query: 'text' }],
      ['ograf_inspect_scene', { layerId: 'id' }],
    ] as const) {
      await expect(tools.find((tool) => tool.name === name)!.execute(args)).rejects.toThrow(
        /not supported/,
      );
    }
    const capture = tools.find((tool) => tool.name === 'ograf_capture')!;
    expect(capture.inputSchema.properties.maxDimension.maximum).toBe(1024);
    await expect(capture.execute({ maxDimension: 1025 })).rejects.toThrow(/maximum/);
    await expect(capture.execute({ maxDimension: 63 })).rejects.toThrow(/minimum/);
    await expect(capture.execute({ maxDimension: Infinity })).rejects.toThrow(/type/);
    const strip = tools.find((tool) => tool.name === 'ograf_render_strip')!;
    await expect(strip.execute({ frames: [] })).rejects.toThrow(/too few/);
    await expect(strip.execute({ frames: [0, 'bad'] })).rejects.toThrow(/frames\[1\]/);
    const measure = tools.find((tool) => tool.name === 'ograf_measure_text')!;
    expect(measure.inputSchema.properties.layerId.description).toContain('Required');
    await expect(measure.execute({ text: 'hello' })).rejects.toThrow(/layerId.*required/);
    await expect(apply.execute({ expectedRevision: 0, operations: [{}] })).rejects.toThrow(
      /type.*required/,
    );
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
