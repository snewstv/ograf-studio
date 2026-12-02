import * as z from 'zod/v4';
import {
  computeKeyframeFrames,
  getTotalFrames,
  getLayerAnimatableProperties,
  getResolvedLayerAnimationTracks,
  getLayerTransformAtFrame,
  getEbuR95SafeAreas,
  patternRows,
  pathConversionError,
  parseEditablePath,
  inspectLottieAnimationData,
  getElementShaderPaint,
  getElementShaderPaints,
  hasElementShaderPaint,
  inspectShaderElement,
  getShaderAnimatableProperties,
  shaderAnimationPropertySpec,
  getLayerModifiers,
  numericModifierProperties,
  getEffectStack,
  effectEnabled,
  effectParams,
  EFFECT_CATALOG,
  effectProperty,
  reviewCompositionDesign,
  resolveOutputLayer,
  type Composition,
  type Project,
} from '@ograf-editor/scene-model';
import { semanticLayerRoleSchema } from './schemas';

export function inspectComposition(composition: Composition, layerId?: string) {
  return {
    id: composition.id,
    name: composition.name,
    width: composition.width,
    height: composition.height,
    frameRate: composition.frameRate,
    totalFrames: getTotalFrames(composition),
    patterns: composition.patterns.map((pattern) => ({
      ...pattern,
      rowsResolved: patternRows(pattern).map((row) => ({
        row: row.row,
        period: row.period,
        direction: row.direction > 0 ? 'right' : 'left',
        cycles: row.cycles,
        phase: row.phase,
        pixelsPerSecond: (row.period * row.cycles * composition.frameRate) / pattern.cycleFrames,
      })),
    })),
    mediaCues: structuredClone(composition.mediaCues ?? []),
    functions: structuredClone(composition.functions ?? []),
    layers: composition.layers
      .filter((layer) => !layerId || layer.id === layerId)
      .map((layer) => ({
        index: composition.layers.indexOf(layer),
        id: layer.id,
        name: layer.name,
        type: layer.element.type,
        ...(['rectangle', 'ellipse', 'path'].includes(layer.element.type)
          ? {
              pathEditing: {
                conversionError: pathConversionError(layer),
                ...(layer.element.type === 'path'
                  ? (() => {
                      try {
                        return { d: layer.element.d, contours: parseEditablePath(layer.element.d) };
                      } catch (e) {
                        return { error: (e as Error).message };
                      }
                    })()
                  : {}),
              },
            }
          : {}),
        ...(layer.element.type === 'lottie'
          ? {
              lottieInspection: layer.element.animationData
                ? {
                    ...inspectLottieAnimationData(layer.element.animationData),
                    width: layer.element.animationData.w,
                    height: layer.element.animationData.h,
                    frameRate: layer.element.animationData.fr,
                    inPoint: layer.element.animationData.ip,
                    outPoint: layer.element.animationData.op,
                  }
                : null,
            }
          : {}),
        ...(getElementShaderPaint(layer.element)
          ? { shaderInspection: inspectShaderElement(getElementShaderPaint(layer.element)!) }
          : {}),
        shaderAnimationProperties: getShaderAnimatableProperties(layer.element).map((property) => ({
          property,
          ...shaderAnimationPropertySpec(layer.element, property),
        })),
        ...(hasElementShaderPaint(layer.element)
          ? {
              shaderPaintInspections: Object.fromEntries(
                getElementShaderPaints(layer.element).map(({ slot, paint }) => [
                  slot,
                  inspectShaderElement(paint),
                ]),
              ),
            }
          : {}),
        modifiers: getLayerModifiers(layer),
        modifierAnimationProperties: numericModifierProperties(layer),
        effectStack: getEffectStack(layer.effects).map((e) => ({
          ...e,
          enabled: effectEnabled(e, layer.effects),
          params: effectParams(e, layer.effects),
          properties: Object.fromEntries(
            Object.keys(EFFECT_CATALOG[e.type].params).map((key) => [key, effectProperty(e, key)]),
          ),
        })),
        visible: layer.isVisible,
        guide: layer.isGuide,
        locked: layer.isLocked,
        groupId: layer.groupId,
        parentId: layer.parentId,
        clipChildren: layer.clipChildren,
        isMaskOnly: layer.isMaskOnly,
        mask: layer.mask,
        lighting: layer.lighting ?? null,
        constraints: layer.constraints,
        autoLayout: layer.autoLayout,
        visualRules: layer.visualRules,
        updateTransition: layer.updateTransition,
        motionPath: layer.motionPath,
        textPath: layer.textPath ?? null,
        motionBlur: layer.motionBlur ?? null,
        semantics: layer.semantics,
        designTokenBindings: layer.designTokenBindings,
        componentLink: componentLinkSummary(layer.componentLink),
        runtimeCollectionId:
          composition.runtimeCollections.find((collection) =>
            collection.prototypeLayerIds.includes(layer.id),
          )?.id ?? null,
        bindings: layer.bindings,
        binding: layer.bindings[0] ?? null,
        animatedProperties: getLayerAnimatableProperties(layer).filter((property) =>
          isAnimatedTrack(getResolvedLayerAnimationTracks(layer)[property] ?? []),
        ),
        loop: layer.loop,
      })),
    lifecycle: composition.keyframes.map((keyframe) => ({ ...keyframe })),
    transitions: composition.transitions.map((transition) => ({ ...transition })),
    dataFields: composition.dataFields.map((field) => ({ ...field })),
    runtimeCollections: composition.runtimeCollections.map((collection) => ({
      ...collection,
      fieldKey:
        composition.dataFields.find((field) => field.id === collection.fieldId)?.key ?? null,
    })),
    components: composition.components.map((component) => ({
      id: component.id,
      name: component.name,
      scope: component.scope ?? 'local',
      layerCount: component.layers.length,
      fieldCount: component.dataFields.length,
      sourceLayers: component.layers.map((layer) => ({
        id: layer.id,
        name: layer.name,
        kind: layer.element.type,
      })),
      sourceFields: component.dataFields.map((field) => ({
        id: field.id,
        key: field.key,
        type: field.type,
      })),
      assetCount: component.resources?.length ?? 0,
      patternCount: component.patterns?.length ?? 0,
      linkedInstanceCount: new Set(
        composition.layers
          .filter((layer) => layer.componentLink?.componentId === component.id)
          .map((layer) => layer.componentLink!.instanceId),
      ).size,
    })),
    designSystem: composition.designSystem,
    layout: {
      ...composition.layout,
      timelineGroups: composition.layout.timelineFolders,
      timelineFoldersDeprecated:
        'Deprecated storage name retained for project compatibility; use timelineGroups and the timeline-group operations.',
      safeAreas: getEbuR95SafeAreas(composition),
    },
  };
}

export function firstStepFrame(composition: Composition): number {
  const stepIds = new Set(
    composition.keyframes
      .filter((keyframe) => keyframe.role === 'step')
      .map((keyframe) => keyframe.id),
  );
  return (
    computeKeyframeFrames(composition).find((item) => stepIds.has(item.keyframeId))?.frame ?? 0
  );
}

export function componentLinkSummary(link: Composition['layers'][number]['componentLink']) {
  if (!link) return null;
  return {
    componentId: link.componentId,
    instanceId: link.instanceId,
    sourceLayerId: link.sourceLayerId,
    overridePaths: link.overridePaths ?? [],
    fieldIds: link.fieldIds ?? {},
    fieldOverridePaths: link.fieldOverridePaths ?? {},
    ...(link.offset ? { offset: link.offset } : {}),
  };
}

export const PROJECT_INCLUDE_SECTIONS = [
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
] as const;
type ProjectIncludeSection = (typeof PROJECT_INCLUDE_SECTIONS)[number];
type ProjectTracksMode = 'none' | 'animated-only' | 'full';

export function isAnimatedTrack(track: Array<{ value: number }>): boolean {
  return track.length > 1 && track.some((key) => !Object.is(key.value, track[0]?.value));
}

export function projectSnapshotProjection(
  snapshot: { sessionId: string; revision: number; project: Project; validation?: unknown },
  include: ProjectIncludeSection[] | undefined,
  tracksMode: ProjectTracksMode,
): Record<string, unknown> {
  if (!include && tracksMode === 'full') {
    return snapshot as unknown as Record<string, unknown>;
  }

  const sections = new Set<ProjectIncludeSection>(include ?? PROJECT_INCLUDE_SECTIONS);
  const project = snapshot.project;
  const projectedProject: Record<string, unknown> = {
    id: project.id,
    mainCompositionId: project.mainCompositionId,
    compositions: project.compositions.map((composition) => {
      const projectedComposition: Record<string, unknown> = {
        id: composition.id,
        name: composition.name,
        width: composition.width,
        height: composition.height,
        backgroundColor: composition.backgroundColor,
        frameRate: composition.frameRate,
      };
      if (sections.has('patterns')) projectedComposition.patterns = composition.patterns;
      if (sections.has('plugins')) {
        projectedComposition.rendererPlugins = (composition.rendererPlugins ?? []).map(
          (snapshot) => ({
            manifest: snapshot.manifest,
            sha256: snapshot.sha256,
            sourceBytes: new TextEncoder().encode(snapshot.source).byteLength,
            licenseBytes: new TextEncoder().encode(snapshot.licenseText).byteLength,
          }),
        );
        projectedComposition.animationPresetPlugins = (
          composition.animationPresetPlugins ?? []
        ).map((snapshot) => ({
          manifest: snapshot.manifest,
          sha256: snapshot.sha256,
          presets: snapshot.presets.map((preset) => ({
            id: preset.id,
            name: preset.name,
            description: preset.description,
            targetKinds: preset.targetKinds,
            parameters: preset.parameters,
            sides: Object.keys(preset.tracks),
          })),
          licenseBytes: new TextEncoder().encode(snapshot.licenseText).byteLength,
        }));
      }
      if (sections.has('layers') || sections.has('elements') || sections.has('tracks')) {
        projectedComposition.layers = composition.layers.map((layer) => {
          const projectedLayer: Record<string, unknown> = { id: layer.id, name: layer.name };
          if (sections.has('layers')) {
            projectedLayer.isVisible = layer.isVisible;
            projectedLayer.isGuide = layer.isGuide;
            projectedLayer.isLocked = layer.isLocked;
            projectedLayer.groupId = layer.groupId;
            projectedLayer.parentId = layer.parentId;
            projectedLayer.clipChildren = layer.clipChildren;
            projectedLayer.isMaskOnly = layer.isMaskOnly;
            projectedLayer.mask = layer.mask;
            projectedLayer.constraints = layer.constraints;
            projectedLayer.autoLayout = layer.autoLayout;
            projectedLayer.motionBlur = layer.motionBlur ?? null;
            projectedLayer.textPath = layer.textPath ?? null;
            projectedLayer.semantics = layer.semantics;
            projectedLayer.designTokenBindings = layer.designTokenBindings;
            projectedLayer.componentLink = componentLinkSummary(layer.componentLink);
            projectedLayer.bindings = layer.bindings;
            projectedLayer.binding = layer.bindings[0] ?? null;
            projectedLayer.animationPresets = layer.animationPresets;
            projectedLayer.animationTrackMode = layer.animationTrackMode;
          }
          if (sections.has('elements')) {
            projectedLayer.element = layer.element;
            projectedLayer.effects = layer.effects;
            projectedLayer.modifiers = layer.modifiers ?? [];
          }
          if (sections.has('tracks') && tracksMode !== 'none') {
            projectedLayer.animationTrackMode = layer.animationTrackMode;
            if (tracksMode === 'full') {
              projectedLayer.keyframes = layer.keyframes;
              projectedLayer.animationTracks = layer.animationTracks;
              projectedLayer.loop = layer.loop;
            } else {
              projectedLayer.animationTracks = Object.fromEntries(
                Object.entries(getResolvedLayerAnimationTracks(layer)).filter(([, track]) =>
                  isAnimatedTrack(track ?? []),
                ),
              );
              projectedLayer.loop = layer.loop
                ? {
                    ...layer.loop,
                    tracks: Object.fromEntries(
                      Object.entries(layer.loop.tracks).filter(([, track]) =>
                        isAnimatedTrack(track ?? []),
                      ),
                    ),
                  }
                : null;
            }
          }
          return projectedLayer;
        });
      }
      if (sections.has('dataFields')) {
        projectedComposition.functions = composition.functions ?? [];
        projectedComposition.dataFields = composition.dataFields;
        projectedComposition.nodosInputFieldIds = composition.nodosInputFieldIds;
        projectedComposition.runtimeCollections = composition.runtimeCollections;
      }
      if (sections.has('dataConnections')) {
        projectedComposition.dataConnections = composition.dataConnections;
      }
      if (sections.has('testRundowns'))
        projectedComposition.testRundowns = composition.testRundowns ?? [];
      if (sections.has('transitions')) {
        projectedComposition.keyframes = composition.keyframes;
        projectedComposition.transitions = composition.transitions;
      }
      if (sections.has('layout')) {
        projectedComposition.layout = {
          ...composition.layout,
          timelineGroups: composition.layout.timelineFolders,
          timelineFoldersDeprecated:
            'Deprecated storage name retained for project compatibility; use timelineGroups and the timeline-group operations.',
          safeAreas: getEbuR95SafeAreas(composition),
        };
      }
      if (sections.has('metadata')) {
        projectedComposition.customActions = composition.customActions;
        projectedComposition.assets = composition.assets;
        projectedComposition.designSystem = composition.designSystem;
        projectedComposition.components = composition.components.map((component) => ({
          id: component.id,
          name: component.name,
          scope: component.scope ?? 'local',
          layerCount: component.layers.length,
          fieldCount: component.dataFields.length,
          sourceLayers: component.layers.map((layer) => ({
            id: layer.id,
            name: layer.name,
            kind: layer.element.type,
          })),
          sourceFields: component.dataFields.map((field) => ({
            id: field.id,
            key: field.key,
            type: field.type,
          })),
        }));
      }
      return projectedComposition;
    }),
  };
  if (sections.has('shaders')) projectedProject.shaders = project.shaders;
  if (sections.has('review'))
    projectedProject.review = project.review
      ? {
          comments: project.review.comments,
          versions: project.review.versions.map(({ snapshot: _snapshot, ...metadata }) => metadata),
          approval: project.review.approval ?? null,
        }
      : { comments: [], versions: [], approval: null };
  if (sections.has('metadata')) {
    projectedProject.documentVersion = project.documentVersion;
    projectedProject.name = project.name;
    projectedProject.description = project.description;
    projectedProject.version = project.version;
    projectedProject.outputLayer = resolveOutputLayer(project.outputLayer);
    projectedProject.author = project.author;
  }

  return {
    sessionId: snapshot.sessionId,
    revision: snapshot.revision,
    project: projectedProject,
    validation: snapshot.validation,
    projection: {
      include: [...sections],
      tracks: sections.has('tracks') ? tracksMode : 'none',
      compatibilityLayerKeyframesIncluded: sections.has('tracks') && tracksMode === 'full',
    },
  };
}

const nonempty = z.array(z.string().min(1)).min(1);
export const sceneQuerySchema = z
  .object({
    compositionId: z.string().optional(),
    roles: z.array(semanticLayerRoleSchema).min(1).optional(),
    tagsAll: nonempty.optional(),
    tagsAny: nonempty.optional(),
    nameContains: z.string().min(1).optional(),
    elementTypes: nonempty.optional(),
    boundFieldKeys: nonempty.optional(),
    visible: z.boolean().optional(),
    animated: z.boolean().optional(),
    frame: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(500).default(100),
    query: z.string().min(1).optional(),
  })
  .strict();
export const sceneInspectSchema = z
  .object({
    compositionId: z.string().optional(),
    layerId: z.string().optional(),
    frame: z.number().int().nonnegative().optional(),
  })
  .strict();
export const sceneTimelineSchema = z
  .object({ compositionId: z.string().optional(), layerIds: z.array(z.string()).optional() })
  .strict();
export const sceneProjectSchema = z
  .object({
    include: z.array(z.enum(PROJECT_INCLUDE_SECTIONS)).min(1).optional(),
    tracks: z.enum(['none', 'animated-only', 'full']).default('full'),
  })
  .strict();
export interface SceneReadContext {
  project: Project;
  activeCompositionId: string;
  revision: number;
}
function compositionFor(context: SceneReadContext, id?: string): Composition {
  const target = id ?? context.activeCompositionId;
  const composition = context.project.compositions.find((item) => item.id === target);
  if (!composition) throw new Error(`Composition not found: ${target}`);
  return composition;
}
// Prevent embedded asset data from dominating a tool response while preserving references and labels.
function omitEmbeddedData(value: unknown): unknown {
  if (typeof value === 'string' && /^data:/i.test(value)) return '[embedded data omitted]';
  if (Array.isArray(value)) return value.map(omitEmbeddedData);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        ['animationData', 'dataUri', 'base64'].includes(key) && child
          ? '[embedded animation omitted]'
          : omitEmbeddedData(child),
      ]),
    );
  return value;
}
export function readScene(context: SceneReadContext, input: unknown) {
  const args = sceneQuerySchema.parse(input);
  const composition = compositionFor(context, args.compositionId);
  const frame = args.frame ?? firstStepFrame(composition);
  if (frame > getTotalFrames(composition))
    throw new Error(
      `Frame ${frame} is beyond the composition total frame ${getTotalFrames(composition)}.`,
    );
  const lower = (value: string) => value.toLocaleLowerCase();
  const fields = new Map(composition.dataFields.map((field) => [field.id, field]));
  const children = new Map<string, string[]>();
  const maskConsumers = new Map<string, Array<{ id: string; name: string }>>();
  for (const layer of composition.layers) {
    if (layer.parentId) {
      const ids = children.get(layer.parentId) ?? [];
      ids.push(layer.id);
      children.set(layer.parentId, ids);
    }
    if (layer.mask) {
      const consumers = maskConsumers.get(layer.mask.sourceLayerId) ?? [];
      consumers.push({ id: layer.id, name: layer.name });
      maskConsumers.set(layer.mask.sourceLayerId, consumers);
    }
  }
  let matched = 0;
  const matches = composition.layers.flatMap((layer, index) => {
    const tracks = getResolvedLayerAnimationTracks(layer);
    const animatedProperties = getLayerAnimatableProperties(layer).filter((property) =>
      isAnimatedTrack(tracks[property] ?? []),
    );
    const bindings = layer.bindings.map((binding) => ({
      fieldId: binding.fieldId,
      targetProperty: binding.targetProperty,
      fieldKey: fields.get(binding.fieldId)?.key ?? null,
      fieldLabel: fields.get(binding.fieldId)?.label ?? null,
      fieldType: fields.get(binding.fieldId)?.type ?? null,
      sourcePath: binding.sourcePath ?? [],
    }));
    const tags = layer.semantics.tags.map(lower);
    const text = layer.element.type === 'text' ? layer.element.content : '';
    if (args.roles && !args.roles.includes(layer.semantics.role)) return [];
    if (args.tagsAll?.some((tag) => !tags.includes(lower(tag)))) return [];
    if (args.tagsAny && !args.tagsAny.some((tag) => tags.includes(lower(tag)))) return [];
    if (args.nameContains && !lower(layer.name).includes(lower(args.nameContains))) return [];
    if (args.query && !lower(`${layer.name} ${text}`).includes(lower(args.query))) return [];
    if (args.elementTypes && !args.elementTypes.includes(layer.element.type)) return [];
    if (args.visible !== undefined && layer.isVisible !== args.visible) return [];
    const animated =
      animatedProperties.length > 0 ||
      layer.element.type === 'pattern' ||
      layer.element.type === 'ticker';
    if (args.animated !== undefined && animated !== args.animated) return [];
    if (
      args.boundFieldKeys &&
      !bindings.some(
        (binding) => binding.fieldKey && args.boundFieldKeys?.includes(binding.fieldKey),
      )
    )
      return [];
    if (++matched > args.limit) return [];
    const pose = getLayerTransformAtFrame(layer, frame);
    return [
      {
        index,
        id: layer.id,
        name: layer.name,
        type: layer.element.type,
        semantics: layer.semantics,
        visible: layer.isVisible,
        locked: layer.isLocked,
        groupId: layer.groupId,
        parentId: layer.parentId,
        mask: layer.mask,
        isMaskOnly: layer.isMaskOnly,
        lighting: layer.lighting ?? null,
        childIds: children.get(layer.id) ?? [],
        maskConsumers: maskConsumers.get(layer.id) ?? [],
        bounds: { ...pose, right: pose.x + pose.width, bottom: pose.y + pose.height },
        bindings,
        designTokenBindings: layer.designTokenBindings.map((binding) => {
          const token = composition.designSystem.tokens.find(
            (candidate) => candidate.id === binding.tokenId,
          );
          return {
            ...binding,
            tokenKey: token?.key ?? null,
            tokenType: token?.type ?? null,
            value: token?.value ?? null,
          };
        }),
        animatedProperties,
        hasLoop:
          Boolean(layer.loop) ||
          layer.element.type === 'pattern' ||
          layer.element.type === 'ticker',
        patternId: layer.element.type === 'pattern' ? layer.element.patternId : null,
        componentLink: componentLinkSummary(layer.componentLink),
        runtimeCollectionId:
          composition.runtimeCollections.find((collection) =>
            collection.prototypeLayerIds.includes(layer.id),
          )?.id ?? null,
      },
    ];
  });
  return {
    revision: context.revision,
    activeCompositionId: context.activeCompositionId,
    composition: {
      id: composition.id,
      name: composition.name,
      width: composition.width,
      height: composition.height,
      frameRate: composition.frameRate,
    },
    frame,
    matched,
    returned: matches.length,
    truncated: matched > matches.length,
    layers: matches,
  };
}
export function inspectScene(context: SceneReadContext, input: unknown) {
  const args = sceneInspectSchema.parse(input);
  const composition = compositionFor(context, args.compositionId);
  const frame = args.frame ?? firstStepFrame(composition);
  if (frame > getTotalFrames(composition))
    throw new Error(
      `Frame ${frame} is beyond the composition total frame ${getTotalFrames(composition)}.`,
    );
  const layer = args.layerId
    ? composition.layers.find((item) => item.id === args.layerId)
    : undefined;
  if (args.layerId && !layer) throw new Error(`Layer not found: ${args.layerId}`);
  const inspected = layer ? inspectComposition(composition, layer.id) : undefined;
  const compositionResult =
    layer && inspected
      ? {
          ...inspected,
          layers: inspected.layers.map((item) => ({
            ...item,
            element: layer.element,
            effects: layer.effects,
            transform: getLayerTransformAtFrame(layer, frame),
            tracks: getResolvedLayerAnimationTracks(layer),
          })),
        }
      : {
          id: composition.id,
          name: composition.name,
          width: composition.width,
          height: composition.height,
          frameRate: composition.frameRate,
          layers: composition.layers
            .slice(0, 500)
            .map(({ id, name, element, isVisible, isLocked, semantics }) => ({
              id,
              name,
              type: element.type,
              visible: isVisible,
              locked: isLocked,
              semantics,
            })),
          matched: composition.layers.length,
          returned: Math.min(composition.layers.length, 500),
          truncated: composition.layers.length > 500,
        };
  return omitEmbeddedData({
    revision: context.revision,
    activeCompositionId: context.activeCompositionId,
    frame,
    composition: compositionResult,
  });
}

export function readTimeline(context: SceneReadContext, input: unknown, strictLayerIds = true) {
  const args = sceneTimelineSchema.parse(input);
  const composition = compositionFor(context, args.compositionId);
  const layers =
    args.layerIds?.length && !strictLayerIds
      ? composition.layers.filter((layer) => args.layerIds?.includes(layer.id))
      : args.layerIds?.length
        ? args.layerIds.map((id) => {
            const layer = composition.layers.find((item) => item.id === id);
            if (!layer) throw new Error(`Layer not found: ${id}`);
            return layer;
          })
        : composition.layers;
  return {
    revision: context.revision,
    activeCompositionId: context.activeCompositionId,
    compositionId: composition.id,
    totalFrames: getTotalFrames(composition),
    lifecycle: computeKeyframeFrames(composition),
    transitions: composition.transitions,
    layers: layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      tracks: getResolvedLayerAnimationTracks(layer),
      loop: layer.loop,
    })),
  };
}
export function readProject(context: SceneReadContext, input: unknown) {
  const args = sceneProjectSchema.parse(input);
  const projected = projectSnapshotProjection(
    { sessionId: 'editor', revision: context.revision, project: context.project },
    args.include ?? ['metadata', 'layers', 'dataFields'],
    args.tracks,
  );
  return omitEmbeddedData({
    ...projected,
    project: { ...(projected.project as object), name: context.project.name },
    activeCompositionId: context.activeCompositionId,
  });
}

export function reviewScene(context: SceneReadContext, compositionId?: string) {
  const composition = compositionFor(context, compositionId);
  return {
    revision: context.revision,
    activeCompositionId: context.activeCompositionId,
    compositionId: composition.id,
    ...reviewCompositionDesign(composition),
  };
}
