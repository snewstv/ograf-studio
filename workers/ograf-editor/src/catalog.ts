import { AUTHORING_OPERATION_TYPES } from '../../../packages/agent-tools/src/operationTypes';

export const MCP_GATEWAY_NAME = 'ograf-studio-gateway';
export const MCP_GATEWAY_VERSION = '0.22.0';
export const MCP_TOOL_NAMES = [
  'ograf_get_capabilities',
  'ograf_query_scene',
  'ograf_inspect_scene',
  'ograf_get_project',
  'ograf_get_timeline',
  'ograf_sample_tracks',
  'ograf_apply_operations',
  'ograf_capture',
  'ograf_render_strip',
  'ograf_measure_text',
  'ograf_review_design',
  'ograf_validate_project',
  'ograf_undo',
  'ograf_redo',
] as const;
export type MCPToolName = (typeof MCP_TOOL_NAMES)[number];
export const MCP_OPERATION_TYPES: readonly string[] = AUTHORING_OPERATION_TYPES;

export const MCP_TOOL_DESCRIPTIONS: Record<MCPToolName, string> = {
  ograf_get_capabilities:
    'Discover supported authoring operations and resources. Request operationTypes to retrieve the canonical schema for up to eight selected operations before applying them.',
  ograf_query_scene:
    'Find layers in a composition using structured filters such as names, semantic roles, tags, element types, bound field keys, visibility and animation. query performs a text match. Returns IDs, revision and frame.',
  ograf_inspect_scene:
    'Inspect a composition or one layer by layerId, optionally at a frame. Returns the revision, layer details, tracks and bindings. Read opaque IDs; do not invent them.',
  ograf_get_project:
    'Read project metadata, layers, data fields and the revision. Use include to request elements, tracks or library sections. Pass the revision as expectedRevision when applying operations.',
  ograf_get_timeline:
    'Read lifecycle, transitions, layer tracks and loops for a composition; optionally filter by layerIds.',
  ograf_sample_tracks:
    'Sample renderer animation tracks in a composition at up to 32 frames, optionally for one layer.',
  ograf_apply_operations:
    'Apply a revision-checked atomic batch. Obtain operation schemas with ograf_get_capabilities operationTypes. mode apply mutates and is undoable; dry-run validates; preview renders; propose awaits operator acceptance.',
  ograf_capture:
    'Capture a PNG of a composition at a frame in the live browser, with maxDimension capped at 1024.',
  ograf_render_strip: 'Render a contact strip for a nonempty array of frames in the live browser.',
  ograf_measure_text:
    'Measure a text layer in the live browser, optionally substituting text and choosing a frame.',
  ograf_review_design: 'Review the composition for deterministic design warnings.',
  ograf_validate_project:
    'Validate the project for structural errors and OGraf compatibility; fix reported errors before completion.',
  ograf_undo: 'Undo the last history change in the connected tab.',
  ograf_redo: 'Redo the last undone history change in the connected tab.',
};
const sessionId = {
  type: 'string',
  enum: ['editor'],
  default: 'editor',
  description: 'Live editor session.',
};
const compositionId = {
  type: 'string',
  description: 'Composition ID; defaults to the active composition.',
};
const frame = { type: 'integer', minimum: 0 };
const stringArray = { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } };
const frames = { type: 'array', minItems: 1, items: frame };
const include = [
  'metadata',
  'layers',
  'elements',
  'tracks',
  'dataFields',
  'dataConnections',
  'testRundowns',
  'review',
  'transitions',
  'layout',
  'patterns',
  'shaders',
  'plugins',
];
const roles = [
  'none',
  'background',
  'container',
  'accent',
  'headline',
  'subheadline',
  'label',
  'value',
  'logo',
  'image',
  'icon',
  'mask',
  'decorative',
  'ticker',
  'score',
  'custom',
];
export const MCP_TOOL_SCHEMAS: Record<MCPToolName, Record<string, unknown>> = {
  ograf_get_capabilities: {
    type: 'object',
    additionalProperties: false,
    properties: {
      operationTypes: {
        ...stringArray,
        maxItems: 8,
        description: 'Operation types whose canonical schemas should be returned.',
      },
    },
  },
  ograf_query_scene: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      roles: { ...stringArray, items: { type: 'string', enum: roles } },
      tagsAll: stringArray,
      tagsAny: stringArray,
      nameContains: { type: 'string', minLength: 1 },
      elementTypes: stringArray,
      boundFieldKeys: stringArray,
      visible: { type: 'boolean' },
      animated: { type: 'boolean' },
      frame,
      limit: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
      query: { type: 'string', minLength: 1 },
    },
  },
  ograf_inspect_scene: {
    type: 'object',
    additionalProperties: false,
    properties: { sessionId, compositionId, layerId: { type: 'string' }, frame },
  },
  ograf_get_project: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      include: { type: 'array', minItems: 1, items: { type: 'string', enum: include } },
      tracks: { type: 'string', enum: ['none', 'animated-only', 'full'], default: 'full' },
    },
  },
  ograf_get_timeline: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      layerIds: { type: 'array', items: { type: 'string' } },
    },
  },
  ograf_sample_tracks: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      layerId: { type: 'string' },
      frames: { ...frames, maxItems: 32 },
    },
  },
  ograf_apply_operations: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId: {
        ...compositionId,
        description:
          'Default target for operations and the composition to display in a multi-composition preview or proposal.',
      },
      mode: { type: 'string', enum: ['apply', 'dry-run', 'preview', 'propose'], default: 'apply' },
      expectedRevision: { type: 'integer', minimum: 0 },
      operations: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: MCP_OPERATION_TYPES },
          },
          required: ['type'],
          description:
            'Request this type schema via ograf_get_capabilities before composing the operation.',
        },
      },
      reason: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      frame,
    },
    required: ['expectedRevision', 'operations'],
  },
  ograf_capture: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      frame,
      reference: {
        type: 'object',
        properties: {
          mimeType: { type: 'string', enum: ['image/png', 'image/jpeg', 'image/webp'] },
          data: { type: 'string', description: 'Base64 image data.' },
        },
        required: ['mimeType', 'data'],
        additionalProperties: false,
      },
      maxDimension: { type: 'integer', minimum: 64, maximum: 1024 },
      matte: { type: 'string', enum: ['checker', 'transparent', 'black', 'white'] },
    },
  },
  ograf_render_strip: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      frames: { ...frames, maxItems: 12 },
      columns: { type: 'integer', minimum: 1 },
      maxDimension: { type: 'integer', minimum: 64, maximum: 1024 },
      labelFrames: { type: 'boolean' },
      matte: { type: 'string', enum: ['checker', 'transparent', 'black', 'white'] },
    },
    required: ['frames'],
  },
  ograf_measure_text: {
    type: 'object',
    additionalProperties: false,
    properties: {
      sessionId,
      compositionId,
      layerId: { type: 'string' },
      text: { type: 'string' },
      frame,
    },
    required: ['layerId'],
  },
  ograf_review_design: {
    type: 'object',
    additionalProperties: false,
    properties: { sessionId, compositionId },
  },
  ograf_validate_project: {
    type: 'object',
    additionalProperties: false,
    properties: { sessionId },
  },
  ograf_undo: { type: 'object', additionalProperties: false, properties: {} },
  ograf_redo: { type: 'object', additionalProperties: false, properties: {} },
};
