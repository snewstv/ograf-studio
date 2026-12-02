import { getAuthoringCapabilities } from '@ograf-editor/agent-tools/discovery';
import {
  inspectScene,
  readProject,
  readScene,
  readTimeline,
  reviewScene,
} from '@ograf-editor/agent-tools/scene-reads';
import {
  computeKeyframeFrames,
  getLayerAnimatableProperties,
  getLayerPropertyValueAtFrame,
  getResolvedLayerAnimationTracks,
  type Layer,
} from '@ograf-editor/scene-model';
import { validateProject } from '@ograf-editor/validation';
import {
  MCP_TOOL_NAMES as WEBMCP_TOOL_NAMES,
  MCP_TOOL_DESCRIPTIONS,
  MCP_TOOL_SCHEMAS,
  type MCPToolName,
} from '../../../../workers/ograf-editor/src/catalog';
import type { CaptureReference } from '../state/captureComparison';
import { getHistorySnapshot, redo, undoProjectSteps } from '../state/historyStore';
import { executeLiveAuthoring, getLiveAuthoringSnapshot } from './liveAuthoring';

export { WEBMCP_TOOL_NAMES };
export type WebMCPToolName = MCPToolName;

interface ModelContext {
  waitForToolsUntil?: (pending: Promise<unknown>) => void;
  registerTool?: (
    tool: {
      name: string;
      title: string;
      description: string;
      inputSchema: Record<string, unknown>;
      annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
      execute: (input: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>;
    },
    options?: { signal: AbortSignal },
  ) => Promise<unknown> | unknown;
}

function getModelContext(): ModelContext | null {
  const doc = globalThis.document as unknown as { modelContext?: ModelContext } | undefined;
  return doc?.modelContext ?? null;
}

export function isWebMCPAvailable(): boolean {
  return typeof getModelContext()?.registerTool === 'function';
}

function roundSample(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface SampledLayerTracks {
  layerId: string;
  name: string;
  kind: string;
  samples: Record<string, number[]>;
  keyframes: Record<string, Array<{ frame: number; value: number; easing: string }>>;
}

export function sampleLayerTracks(layer: Layer, frames: number[]): SampledLayerTracks {
  const tracks = getResolvedLayerAnimationTracks(layer);
  const samples: Record<string, number[]> = {};
  const keyframes: Record<string, Array<{ frame: number; value: number; easing: string }>> = {};
  for (const property of getLayerAnimatableProperties(layer)) {
    samples[property] = frames.map((frame) =>
      roundSample(getLayerPropertyValueAtFrame(layer, property, frame)),
    );
    keyframes[property] = (tracks[property] ?? []).map((keyframe) => ({
      frame: keyframe.frame,
      value: roundSample(keyframe.value),
      easing: keyframe.easing,
    }));
  }
  return { layerId: layer.id, name: layer.name, kind: layer.element.type, samples, keyframes };
}

/** The native registry, the tab socket and the assistant all dispatch here. */
async function executeLocal(name: WebMCPToolName, input: unknown): Promise<unknown> {
  if (!Object.hasOwn(MCP_TOOL_SCHEMAS, name)) throw new Error(`Unknown WebMCP tool: ${name}`);
  const { sessionId = 'editor', ...args } = validateToolInput(name, input, MCP_TOOL_SCHEMAS[name]);
  if (sessionId !== 'editor') throw new Error('The connected tab exposes the editor session only.');
  const snapshot = getLiveAuthoringSnapshot();
  const compositionId = (args.compositionId as string | undefined) ?? snapshot.activeCompositionId;
  const frame = (args.frame as number | undefined) ?? 0;
  switch (name) {
    case 'ograf_get_capabilities':
      return {
        ...getAuthoringCapabilities({
          operationTypes: args.operationTypes as string[] | undefined,
        }),
        transport: 'browser-tab',
        tools: WEBMCP_TOOL_NAMES,
        modes: ['apply', 'dry-run', 'preview', 'propose'],
      };
    case 'ograf_get_project':
      return readProject(snapshot, args);
    case 'ograf_query_scene':
      return readScene(snapshot, args);
    case 'ograf_inspect_scene':
      return inspectScene(snapshot, args);
    case 'ograf_get_timeline':
      return readTimeline(snapshot, args);
    case 'ograf_validate_project':
      return validateProject(snapshot.project);
    case 'ograf_review_design':
      return reviewScene(snapshot, compositionId);
    case 'ograf_apply_operations':
      return executeLiveAuthoring(args);
    case 'ograf_capture': {
      const { captureAgentPng } = await import('../state/agentCapture');
      return captureAgentPng({
        target: 'composition',
        project: snapshot.project,
        compositionId,
        frame,
        maxDimension: (args.maxDimension as number | undefined) ?? 900,
        matte: (args.matte as string | undefined) ?? 'checker',
        reference: args.reference as CaptureReference | undefined,
      });
    }
    case 'ograf_render_strip': {
      const { renderAgentStripPng } = await import('../state/agentCapture');
      return renderAgentStripPng({
        project: snapshot.project,
        compositionId,
        frames: args.frames as number[],
        columns: (args.columns as number | undefined) ?? 3,
        maxDimension: (args.maxDimension as number | undefined) ?? 900,
        labelFrames: (args.labelFrames as boolean | undefined) ?? true,
        matte: (args.matte as string | undefined) ?? 'checker',
      });
    }
    case 'ograf_measure_text': {
      const { measureAgentText } = await import('../state/agentCapture');
      return measureAgentText({
        project: snapshot.project,
        compositionId,
        frame,
        layerId: args.layerId as string,
        text: args.text as string | undefined,
      });
    }
    case 'ograf_sample_tracks': {
      const composition = snapshot.project.compositions.find(
        (candidate) => candidate.id === compositionId,
      );
      if (!composition) throw new Error(`Composition not found: ${compositionId}`);
      const frames =
        (args.frames as number[] | undefined) ??
        computeKeyframeFrames(composition)
          .slice(0, 32)
          .map((item) => item.frame);
      const layers = args.layerId
        ? composition.layers.filter((layer) => layer.id === args.layerId)
        : composition.layers;
      if (!layers.length && args.layerId)
        throw new Error(`Layer not found: ${String(args.layerId)}`);
      return {
        compositionId,
        revision: snapshot.revision,
        frames,
        layers: layers.map((layer) => sampleLayerTracks(layer, frames)),
      };
    }
    case 'ograf_undo':
    case 'ograf_redo': {
      const isUndo = name === 'ograf_undo';
      const history = getHistorySnapshot();
      if (isUndo) undoProjectSteps(1);
      else redo();
      const applied = isUndo
        ? getHistorySnapshot().future.length > history.future.length
        : getHistorySnapshot().past.length > history.past.length;
      return { applied, revision: getLiveAuthoringSnapshot().revision };
    }
  }
}

function validateToolInput(
  name: WebMCPToolName,
  input: unknown,
  schema: Record<string, unknown>,
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error(`${name}: input must be an object.`);
  const args = input as Record<string, unknown>;
  function validate(value: unknown, rule: Record<string, unknown>, path: string): void {
    const type = rule.type;
    const valid =
      type === 'array'
        ? Array.isArray(value)
        : type === 'integer'
          ? typeof value === 'number' && Number.isInteger(value)
          : type === 'number'
            ? typeof value === 'number' && Number.isFinite(value)
            : type === 'object'
              ? value !== null && typeof value === 'object' && !Array.isArray(value)
              : !type || typeof value === type;
    if (!valid) throw new Error(`${name}: ${path} has an invalid type.`);
    if (Array.isArray(rule.enum) && !rule.enum.includes(value))
      throw new Error(`${name}: ${path} has an unsupported value.`);
    if (typeof value === 'number' && typeof rule.minimum === 'number' && value < rule.minimum)
      throw new Error(`${name}: ${path} is below the minimum.`);
    if (typeof value === 'number' && typeof rule.maximum === 'number' && value > rule.maximum)
      throw new Error(`${name}: ${path} exceeds the maximum.`);
    if (
      typeof value === 'string' &&
      typeof rule.minLength === 'number' &&
      value.length < rule.minLength
    )
      throw new Error(`${name}: ${path} is too short.`);
    if (Array.isArray(value)) {
      if (typeof rule.minItems === 'number' && value.length < rule.minItems)
        throw new Error(`${name}: ${path} has too few items; a non-empty array is required.`);
      if (typeof rule.maxItems === 'number' && value.length > rule.maxItems)
        throw new Error(`${name}: ${path} has too many items.`);
      if (rule.items && typeof rule.items === 'object')
        value.forEach((item, index) =>
          validate(item, rule.items as Record<string, unknown>, `${path}[${index}]`),
        );
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== null && prototype !== Object.prototype)
        throw new Error(`${name}: ${path} must be a plain object.`);
      const object = value as Record<string, unknown>;
      const properties = (rule.properties ?? {}) as Record<string, Record<string, unknown>>;
      for (const key of (rule.required as string[] | undefined) ?? []) {
        if (!Object.hasOwn(object, key)) throw new Error(`${name}: ${path}.${key} is required.`);
      }
      for (const [key, child] of Object.entries(object)) {
        if (Object.hasOwn(properties, key)) validate(child, properties[key]!, `${path}.${key}`);
        else if (rule.additionalProperties === false)
          throw new Error(`${name}: ${path}.${key} is not supported.`);
      }
    }
  }
  validate(args, schema, 'input');
  return args;
}

type Registration = { controller: AbortController; promise: Promise<string[]> };
const registrations = new Map<ModelContext, Registration>();

/** Unregister native tools, including registrations still in progress. */
export function disposeWebMCPTools(): void {
  for (const registration of registrations.values()) registration.controller.abort();
  registrations.clear();
}

/** Register once per page context; a failed batch is rolled back and can be retried. */
export function registerWebMCPTools(): Promise<string[]> {
  const context = getModelContext();
  if (typeof context?.registerTool !== 'function') return Promise.resolve([]);
  const existing = registrations.get(context);
  if (existing) return existing.promise;
  const controller = new AbortController();
  const registration: Registration = { controller, promise: Promise.resolve([]) };
  registrations.set(context, registration);
  registration.promise = (async () => {
    const registered: string[] = [];
    for (const name of WEBMCP_TOOL_NAMES) {
      if (controller.signal.aborted) return [];
      const inputSchema = MCP_TOOL_SCHEMAS[name];
      try {
        await context.registerTool!(
          {
            name,
            title: name.replace(/^ograf_/, '').replaceAll('_', ' '),
            description: MCP_TOOL_DESCRIPTIONS[name],
            inputSchema,
            annotations: {
              readOnlyHint: !['ograf_apply_operations', 'ograf_undo', 'ograf_redo'].includes(name),
              untrustedContentHint: true,
            },
            execute: async (input, options) => {
              options?.signal?.throwIfAborted();
              try {
                return await executeLocal(name, input);
              } catch (error) {
                options?.signal?.throwIfAborted();
                // Browsers hide the reason when a registered callback rejects.
                return {
                  isError: true,
                  error: error instanceof Error ? error.message : 'Tool execution failed.',
                };
              }
            },
          },
          { signal: controller.signal },
        );
      } catch {
        controller.abort();
        if (registrations.get(context) === registration) registrations.delete(context);
        throw new Error(`Could not register WebMCP tool ${name}.`);
      }
      if (controller.signal.aborted) return [];
      registered.push(name);
    }
    if (typeof window !== 'undefined')
      window.dispatchEvent(new CustomEvent('ograf:webmcp-tools', { detail: registered }));
    return registered;
  })();
  context.waitForToolsUntil?.(registration.promise);
  return registration.promise;
}

/**
 * Existing internal bridge used by the gateway and in-app assistant.
 * Reuses the local handlers independently of native browser API support.
 */
export const webmcpFallbackBridge = {
  async getTools(): Promise<Array<{ name: string }>> {
    return WEBMCP_TOOL_NAMES.map((name) => ({ name }));
  },
  async executeTool(name: WebMCPToolName, args: Record<string, unknown> = {}): Promise<unknown> {
    return executeLocal(name, args);
  },
};
