/**
 * MCP/WebMCP tool catalog shared by the gateway (worker) and the editor tab.
 * Dependency-free on purpose: the editor test suite imports this file by
 * relative path and asserts the names match `WEBMCP_TOOL_NAMES`, so the two
 * surfaces cannot drift apart silently.
 *
 * Schemas mirror `providerToolDefinition()` output shape (JSON Schema draft-7
 * style, `{ type: 'object', properties, required? }`) for the parameters the
 * gateway actually forwards. Full canonical schemas live in
 * `packages/agent-tools`; the tab executes the canonical handlers.
 */
export const MCP_GATEWAY_NAME = 'ograf-studio-gateway';
export const MCP_GATEWAY_VERSION = '0.22.0';

/** Must stay identical to `WEBMCP_TOOL_NAMES` in `apps/editor/src/cloud/webmcpHost.ts`. */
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

/** Must stay identical to the operation `type` literals in `authoringOperationSchema` (packages/agent-tools/src/schemas.ts). Enforced by the anti-drift test in `aiChat.test.ts`. */
export const MCP_OPERATION_TYPES: string[] = [
  'add_asset',
  'add_canvas_guide',
  'add_custom_action',
  'add_data_connection',
  'add_data_field',
  'add_effect',
  'add_layer',
  'add_lifecycle_step',
  'add_media_cue',
  'add_modifier',
  'add_review_comment',
  'apply_animation_preset',
  'apply_style_pack',
  'bind_design_token',
  'create_lower_third',
  'create_repeater',
  'create_runtime_collection',
  'create_timeline_group',
  'duplicate_effect',
  'duplicate_group',
  'duplicate_modifier',
  'edit_path',
  'group_layers',
  'instantiate_component',
  'make_component_unique',
  'move_lifecycle_keyframe',
  'move_property_key',
  'refresh_component_instances',
  'remove_animation_preset_plugin',
  'remove_asset',
  'remove_canvas_guide',
  'remove_component',
  'remove_custom_action',
  'remove_data_connection',
  'remove_data_field',
  'remove_design_token',
  'remove_effect',
  'remove_layer',
  'remove_layer_loop',
  'remove_lifecycle_step',
  'remove_media_cue',
  'remove_modifier',
  'remove_property_key',
  'remove_renderer_plugin',
  'remove_runtime_collection',
  'remove_style_pack',
  'remove_tiling_pattern',
  'rename_component',
  'rename_layer',
  'rename_lifecycle_keyframe',
  'rename_timeline_group',
  'reorder_effects',
  'reorder_layers',
  'reorder_modifiers',
  'reset_component_overrides',
  'reset_property_animation',
  'retime_animation_phase',
  'save_component',
  'save_review_version',
  'set_composition',
  'set_composition_layout',
  'set_design_system_name',
  'set_layer_binding',
  'set_layer_bindings',
  'set_layer_crop',
  'set_layer_flags',
  'set_layer_layout',
  'set_layer_lighting',
  'set_layer_loop',
  'set_layer_mask',
  'set_layer_motion',
  'set_layer_semantics',
  'set_layer_visual_rules',
  'set_logic_functions',
  'set_loop_property_track',
  'set_project_metadata',
  'set_property_key',
  'set_property_key_easing',
  'set_property_track',
  'set_review_approval',
  'set_review_comment_resolved',
  'set_test_rundowns',
  'set_tiling_pattern',
  'set_timeline_group_color',
  'set_transition',
  'stagger_property_track',
  'unbind_design_token',
  'ungroup_layers',
  'ungroup_timeline_group',
  'update_asset',
  'update_canvas_guide',
  'update_component_field',
  'update_component_from_layers',
  'update_component_layer',
  'update_custom_action',
  'update_data_connection',
  'update_data_field',
  'update_effect',
  'update_effects',
  'update_element',
  'update_media_cue',
  'update_modifier',
  'update_runtime_collection',
  'update_transform',
  'upsert_design_token',
];

export type MCPToolName = (typeof MCP_TOOL_NAMES)[number];

export const MCP_TOOL_DESCRIPTIONS: Record<MCPToolName, string> = {
  ograf_get_capabilities:
    'Capabilities first: discover what the live tab can author. Call with sections like ["elements","effects","shaders","tiling","loops"] to learn valid kinds, effect types, shader/texture limits and loop support. Per-tab, login-gated cloud only. Use before creating shaders, patterns, effects or Lottie.',
  ograf_query_scene:
    'Semantic scene query over the live editor project. Examples: "list all text layers", "which layers are animated?", "find red boxes". Takes a natural-language query string and returns matching layers with ids/names/kinds. Use to ground a request before inspecting or editing.',
  ograf_inspect_scene:
    'Detailed inspection of layers, tracks and bindings. Omit layerId for a compact layer list (id, name, kind) or pass layerId for one layer with transform, element, effects, tracks, bindings and pathEditing/lottieInspection when present. Always inspect to resolve a human name to its opaque layerId and to read current fill/content/transform before editing. Ids are opaque: never invent them.',
  ograf_get_project:
    'Project snapshot (honors include/tracks projection). include e.g. ["shaders","patterns"] for library resources; tracks is none, animated-only or full. Always read the snapshot revision and pass it as expectedRevision in ograf_apply_operations. Prefer this plus ograf_inspect_scene to ground every edit.',
  ograf_get_timeline:
    'Compositions and lifecycle summary. Returns composition ids/names, width/height, frameRate, totalFrames and Start/Step/End lifecycle keyframes. Use to pick compositionId and a valid frame for animation, capture or strip, and to retime lifecycle with move_lifecycle_keyframe (Start cannot move, Start/End cannot be removed).',
  ograf_sample_tracks:
    'Sampled animation track values through the same engine the renderer uses. Takes layerId plus frames array (max 32). Returns interpolated values per frame plus authored keyframes. Use to verify motion, check loop continuity (compare frame 0 vs full cycle) and to pick keyframe frames for set_property_key/track.',
  ograf_apply_operations:
    'Atomic apply, dry-run, rendered preview, or Accept/Reject proposal. Mutations run in the connected editor tab with revision checks (expectedRevision from ograf_get_project; stale revision rejects loudly). Each operation needs a valid `type` from the type enum; never invent operation names, kinds or fields. Layer edits always need a `patch` object plus a selector (layerId, or layerName to resolve by name, never both): update_element/update_transform/update_effect/update_effects/set_layer_semantics without `patch` never changes anything. Text family: {"type":"add_layer","kind":"text","name":"Titulo","element":{"content":"NOVO TITULO"}} (text layers use `content`, never `text`; recolor via {"type":"update_element","layerId":"<id>","patch":{"fill":"#00ff00"}}). Shape family: kinds are exactly rectangle, ellipse, text, image, path, pattern, image-sequence, lottie, shader — never rect or abbreviations. Example red box: {"type":"add_layer","kind":"rectangle","name":"Caixa","transform":{"x":100,"y":100,"width":200,"height":200},"element":{"fill":"#ff0000"}}. Image family: use add_asset (base64, no data-URI prefix) then add_layer kind image with element src asset:<id>. Timeline family: set_property_key needs layer selector plus property (x,y,width,height,rotation,opacity,blur,dropShadow*,strokeWidth,fill.stops[N].offset,shader params, effects.ID.*), integer frame and numeric value; set_property_track/set_loop_property_track take keys [{frame,value,easing?}]; scope authored (default, every lifecycle frame) vs frame (single frame + required frame). Example slide title: {"type":"set_property_track","layerId":"<id>","property":"x","keys":[{"frame":0,"value":100,"easing":"ease-out"},{"frame":30,"value":600,"easing":"ease-in-out"}]}; verify with ograf_sample_tracks. Easings: linear, ease-in/out/in-out, quad/cubic/quart/quint/sine/expo/circ/back/bounce/elastic (-in/-out/-in-out). Effects family: add_effect/update_effect (patch {name?,enabled?,blendMode?,blendOpacity?,params?,shader?}, new effects start bypassed, pick blendMode to enable), duplicate_effect/remove_effect/reorder_effects; shader effect needs complete patch.shader with fragmentSource (WebGL2 mainImage, no inputImage, iChannel0 is the incoming stack). Data family: add_data_field/set_layer_binding/set_layer_bindings/bind_design_token/upsert_design_token; inspect bindings first, never invent fieldId/fieldKey. Recipe families: create_lower_third/create_bug/create_ticker/create_scoreboard/create_clock, create_repeater vs create_runtime_collection, group_layers/ungroup_layers, save_component/instantiate_component. Rename/move families: rename_layer/rename_component/move_property_key/reorder_layers/set_composition/set_project_metadata. Mode apply lands live and stays undoable (default for the requested edit); use mode propose only when uncertain, structural or visually consequential and needing human Accept/Reject before landing.',
  ograf_capture:
    'Rendered PNG capture of the live tab (foreground tab required). Takes compositionId, frame and maxDimension (64..4096). Use to verify a visual change after apply, or to show before/after. Fails loudly when the tab is backgrounded: keep the editor tab focused.',
  ograf_render_strip:
    'Multi-frame contact strip from the live tab. Takes compositionId plus frames array (e.g. early, middle, late and loop-boundary). Use to check motion, entrance/exit transitions and loop continuity without manual scrubbing.',
  ograf_measure_text:
    'Browser text measurement in the live tab. Takes layerId or raw text plus frame. Returns width/height with the real canvas fonts. Use before sizing panels, lower-thirds or tickers so text never clips.',
  ograf_review_design:
    'Deterministic design QA review. Returns contrast, safe-area (EBU R95), overflow, small-text and animation warnings for the active composition. Prefer includeReview-style checks after visual edits; fix warnings with targeted apply_operations rather than restyling everything.',
  ograf_validate_project:
    'Project validation (migrate plus validate): the OGraf conformance gate (validateProject in packages/validation plus EBU manifest schema and certify/export checks). Returns errors and warnings for ids, references, assets, lifecycle and OGraf portability. Run after structural, text or animation edits (add/remove/group/component/collection, text sizing, keyframes) and before claiming done; fix every reported error in the same turn. Text hot spots: minFontSize between 1 and the authored fontSize, lineHeight at least 0.5, autoFit one of auto-size/shrink-to-fit/fit-to-width/squeeze/fixed.',
  ograf_undo:
    'Undo in the connected editor tab (History, coalesced, no args). Use when the user says desfazer, voltar or undo, or to revert your own just-applied change that missed. Applied operations always stay undoable: prefer undo over a compensating edit.',
  ograf_redo:
    'Redo in the connected editor tab (no args). Use only to re-apply an undone change the user explicitly wants back.',
};

const sessionId = {
  sessionId: {
    type: 'string',
    description: 'Authoring session id (editor:<projectId>).',
    default: 'editor',
  },
};

export const MCP_TOOL_SCHEMAS: Record<MCPToolName, Record<string, unknown>> = {
  ograf_get_capabilities: {
    type: 'object',
    properties: {
      sections: {
        type: 'array',
        description:
          'Capability sections to read, e.g. ["elements","effects","shaders","tiling","loops"]. Omit for the default set.',
        items: { type: 'string' },
      },
    },
  },
  ograf_query_scene: {
    type: 'object',
    properties: {
      ...sessionId,
      query: {
        type: 'string',
        description: 'Natural-language scene question, e.g. "list all text layers".',
      },
    },
  },
  ograf_inspect_scene: {
    type: 'object',
    properties: {
      ...sessionId,
      layerId: {
        type: 'string',
        description: 'Opaque layer id for full detail. Omit for the compact id/name/kind list.',
      },
    },
  },
  ograf_get_project: {
    type: 'object',
    properties: {
      ...sessionId,
      include: {
        type: 'array',
        description:
          'Extra resource sections, e.g. ["shaders","patterns"]. Omit for the core snapshot.',
        items: { type: 'string' },
      },
      tracks: {
        type: 'string',
        description:
          'Animation track projection. Use animated-only to check what moves without the full payload.',
        enum: ['none', 'animated-only', 'full'],
      },
    },
  },
  ograf_get_timeline: {
    type: 'object',
    description:
      'Lists compositions with ids, names, frameRate, totalFrames and lifecycle keyframes.',
    properties: { ...sessionId },
  },
  ograf_sample_tracks: {
    type: 'object',
    properties: {
      ...sessionId,
      layerId: { type: 'string', description: 'Opaque layer id from ograf_inspect_scene.' },
      frames: {
        type: 'array',
        description: 'Frames to sample (max 32), e.g. [0,15,30].',
        items: { type: 'integer', minimum: 0 },
      },
    },
  },
  ograf_apply_operations: {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        description:
          'apply lands live and stays undoable (default for the requested edit); propose asks for human Accept/Reject; dry-run/preview validate without mutating.',
        enum: ['apply', 'dry-run', 'preview', 'propose'],
        default: 'apply',
      },
      sessionId: {
        type: 'string',
        description: 'Authoring session id (editor:<projectId>).',
        default: 'editor',
      },
      expectedRevision: {
        type: 'integer',
        description:
          'Project revision from ograf_get_project. Stale revisions reject loudly: re-read and retry.',
        minimum: 0,
      },
      // Operation vocabulary for the model: every item needs a valid type
      // from MCP_OPERATION_TYPES (never invent operation names).
      operations: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          description:
            'One authoring operation. `type` is required and must be one of the enum values (never invent types). Layer edits (update_element, update_transform, update_effect, update_effects, set_layer_semantics) also require a `patch` object plus a layer selector (layerId or layerName, never both). add_layer requires kind (rectangle, ellipse, text, image, path, pattern, image-sequence, lottie, shader); text layers use element.content. Timeline ops need property plus frame/keys; data ops need fieldId/fieldKey plus targetProperty.',
          properties: {
            type: {
              type: 'string',
              description: 'Operation discriminator from the shared vocabulary.',
              enum: MCP_OPERATION_TYPES,
            },
          },
          required: ['type'],
        },
      },
      reason: { type: 'string', description: 'Short reason shown in History for this batch.' },
      title: {
        type: 'string',
        description: 'Proposal title for mode propose (shown in the review panel).',
      },
      description: {
        type: 'string',
        description: 'Proposal details for mode propose (shown in the review panel).',
      },
    },
    required: ['expectedRevision', 'operations'],
  },
  ograf_capture: {
    type: 'object',
    properties: {
      ...sessionId,
      compositionId: {
        type: 'string',
        description: 'Composition id from ograf_get_timeline. Omit for the active composition.',
      },
      frame: { type: 'integer', description: 'Frame to capture (0..totalFrames).', minimum: 0 },
      maxDimension: {
        type: 'integer',
        description: 'Longest edge in px.',
        minimum: 64,
        maximum: 4096,
      },
    },
  },
  ograf_render_strip: {
    type: 'object',
    properties: {
      ...sessionId,
      compositionId: {
        type: 'string',
        description: 'Composition id from ograf_get_timeline. Omit for the active composition.',
      },
      frames: {
        type: 'array',
        description: 'Frames for the contact strip, e.g. [0,15,30].',
        items: { type: 'integer', minimum: 0 },
      },
    },
  },
  ograf_measure_text: {
    type: 'object',
    properties: {
      ...sessionId,
      layerId: {
        type: 'string',
        description: 'Text layer id for its current string. Omit when measuring raw text.',
      },
      text: { type: 'string', description: 'Raw text to measure when no layerId is given.' },
      frame: { type: 'integer', description: 'Frame for the measurement.', minimum: 0 },
    },
  },
  ograf_review_design: {
    type: 'object',
    description:
      'Deterministic QA: contrast, safe areas, overflow, small text and animation warnings.',
    properties: { ...sessionId },
  },
  ograf_validate_project: {
    type: 'object',
    description: 'Migrate plus validate: structural errors and warnings for the whole project.',
    properties: { ...sessionId },
  },
  ograf_undo: {
    type: 'object',
    description: 'Undo the last change in the connected tab (History, coalesced). No arguments.',
    properties: {},
  },
  ograf_redo: {
    type: 'object',
    description: 'Redo the last undone change in the connected tab. No arguments.',
    properties: {},
  },
};
