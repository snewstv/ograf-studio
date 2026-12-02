import { describe, expect, it } from 'vitest';
import { createProject, getLayerTransformAtFrame } from '@ograf-editor/scene-model';
import { applyAuthoringOperations } from '@ograf-editor/authoring-core';
import { inspectScene, readProject, readScene, readTimeline, reviewScene } from './sceneReads';

function fixture() {
  const project = applyAuthoringOperations(createProject({ name: 'News' }), [
    {
      type: 'add_layer',
      kind: 'text',
      name: 'Headline',
      element: { content: 'Original headline' },
    },
    { type: 'add_layer', kind: 'rectangle', name: 'Panel' },
  ]).project;
  const main = project.compositions[0]!;
  const other = structuredClone(main);
  other.id = 'other';
  other.name = 'Other';
  const text = other.layers.find((layer) => layer.element.type === 'text')!;
  if (text.element.type !== 'text') throw new Error('Expected text layer');
  text.element.content = 'Breaking news';
  text.semantics.tags.push('news');
  project.compositions.push(other);
  return {
    project,
    main,
    other,
    text,
    context: { project, activeCompositionId: other.id, revision: 7 },
  };
}

describe('live scene reads', () => {
  it('uses the active composition and honors an explicit composition even with identical layer IDs', () => {
    const { context, main, other, text } = fixture();
    expect(readScene(context, { query: 'breaking' })).toMatchObject({
      revision: 7,
      composition: { id: other.id },
      matched: 1,
      layers: [{ id: text.id }],
    });
    expect(readScene(context, { compositionId: main.id, query: 'breaking' }).matched).toBe(0);
    expect(readScene(context, { tagsAll: ['NEWS'], limit: 1 })).toMatchObject({
      matched: 1,
      returned: 1,
    });
    expect(readScene(context, { limit: 1 })).toMatchObject({
      matched: 2,
      returned: 1,
      truncated: true,
    });
  });
  it('returns actual target content and tracks and rejects wrong selectors', () => {
    const { context, other, text } = fixture();
    expect(inspectScene(context, { layerId: text.id })).toMatchObject({
      composition: {
        id: other.id,
        layers: [
          {
            id: text.id,
            element: { content: 'Breaking news' },
            transform: getLayerTransformAtFrame(text, 0),
          },
        ],
      },
    });
    expect(readTimeline(context, { layerIds: [text.id] })).toMatchObject({
      compositionId: other.id,
      layers: [{ id: text.id, tracks: expect.any(Object) }],
    });
    expect(() => readTimeline(context, { layerIds: ['missing'] })).toThrow(/Layer not found/);
    expect(() => inspectScene(context, { compositionId: 'missing' })).toThrow(
      /Composition not found/,
    );
  });
  it('projects project metadata and returns deterministic review', () => {
    const { context, other } = fixture();
    other.assets.push({
      id: 'asset',
      kind: 'image',
      name: 'image',
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,SGVsbG8=',
    });
    expect(readProject(context, { include: ['layers'], tracks: 'none' })).toMatchObject({
      revision: 7,
      activeCompositionId: other.id,
      project: { name: 'News' },
    });
    const selected = readProject(context, { include: ['elements'], tracks: 'none' });
    expect(selected).toMatchObject({
      projection: { include: ['elements'], tracks: 'none' },
      project: {
        compositions: expect.arrayContaining([
          expect.objectContaining({
            layers: expect.arrayContaining([
              expect.objectContaining({ element: expect.any(Object) }),
            ]),
          }),
        ]),
      },
    });
    expect(JSON.stringify(selected)).not.toContain('animationTracks');
    const redacted = readProject(context, {});
    expect(JSON.stringify(redacted)).not.toContain('data:image/png;base64,SGVsbG8=');
    expect(reviewScene(context)).toMatchObject({ revision: 7, compositionId: other.id });
  });
});
