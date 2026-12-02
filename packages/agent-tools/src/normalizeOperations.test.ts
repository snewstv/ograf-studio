import { describe, expect, it } from 'vitest';
import { createProject } from '@ograf-editor/scene-model';
import { applyAuthoringOperations } from '@ograf-editor/authoring-core';
import { normalizeOperationSelectors, sentOperations } from './normalizeOperations';

const project = () => createProject({ name: 'Fixture' });

describe('normalizeOperationSelectors structural gate', () => {
  it('normalizes a valid operation', () => {
    const typed = normalizeOperationSelectors(project(), [
      { type: 'set_project_metadata', name: 'Renamed' },
    ]);
    expect(typed).toHaveLength(1);
    expect(typed[0]?.type).toBe('set_project_metadata');
  });

  it('rejects null items without crashing', () => {
    expect(() => normalizeOperationSelectors(project(), [null])).toThrow(
      /Operation 0: operation must be an object with a string type field \(got null\)/,
    );
  });

  it('rejects operations without a type (change de cor sem type)', () => {
    expect(() => normalizeOperationSelectors(project(), [{ frame: 45 }])).toThrow(
      /Operation 0: operation must be an object with a string type field/,
    );
  });

  it('rejects nested operation envelopes without crashing', () => {
    expect(() =>
      normalizeOperationSelectors(project(), [
        {
          operation: { type: 'set_project_metadata', name: 'X' },
        },
      ]),
    ).toThrow(/Operation 0: operation must be an object with a string type field/);
  });
});

describe('missing nested fields fail loud and legible (preview regression)', () => {
  const fixture = () => {
    const withCard = applyAuthoringOperations(project(), [
      { type: 'add_layer', kind: 'rectangle', name: 'Card' },
    ]).project;
    return { withCard, cardId: withCard.compositions[0]!.layers[0]!.id };
  };

  it.each([
    ['update_element', (id: string) => ({ type: 'update_element', layerId: id })],
    ['update_transform', (id: string) => ({ type: 'update_transform', layerId: id })],
    [
      'update_effect',
      (id: string) => ({ type: 'update_effect', layerId: id, effectId: 'fx-nope' }),
    ],
    ['update_effects', (id: string) => ({ type: 'update_effects', layerId: id })],
    ['set_layer_semantics', (id: string) => ({ type: 'set_layer_semantics', layerId: id })],
  ])('%s without patch names the missing patch object', (_label, makeOp) => {
    const { withCard, cardId } = fixture();
    const op = (makeOp as (id: string) => unknown)(cardId);
    expect(() => normalizeOperationSelectors(withCard, [op])).toThrow(
      /Operation 0: .* requires a 'patch' object/,
    );
    expect(String(consumedError(() => normalizeOperationSelectors(withCard, [op])))).not.toContain(
      'Cannot read properties',
    );
  });

  it.each([
    ['reorder_layers', { type: 'reorder_layers' }],
    ['add_asset', { type: 'add_asset' }],
    ['set_layer_bindings', { type: 'set_layer_bindings' }],
  ])('%s with missing fields never leaks engine TypeErrors', (_label, op) => {
    expect(() => normalizeOperationSelectors(project(), [op])).toThrow(/Operation 0: /);
    expect(String(consumedError(() => normalizeOperationSelectors(project(), [op])))).not.toContain(
      'Cannot read properties',
    );
  });
});

function consumedError(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return null;
}

describe('batch normalization', () => {
  it('expands a multi-target update and retains its original index', () => {
    const initial = applyAuthoringOperations(project(), [
      { type: 'add_layer', kind: 'rectangle', name: 'Card A' },
      { type: 'add_layer', kind: 'rectangle', name: 'Card B' },
    ]).project;
    const ops = normalizeOperationSelectors(initial, [
      { type: 'update_element', layerNamePattern: 'Card *', patch: { fill: '#ff0000' } },
    ]);
    expect(ops).toHaveLength(2);
    expect(ops.map((op) => sentOperations.get(op)?.index)).toEqual([0, 0]);
    const result = applyAuthoringOperations(initial, ops).project;
    expect(
      result.compositions[0]!.layers.map((layer) =>
        'fill' in layer.element ? layer.element.fill : undefined,
      ),
    ).toEqual(['#ff0000', '#ff0000']);
  });

  it('expands merged edits against the projected layer and preserves their source index', () => {
    const initial = applyAuthoringOperations(project(), [
      { type: 'add_layer', kind: 'rectangle', name: 'Card' },
    ]).project;
    const ops = normalizeOperationSelectors(initial, [
      { type: 'update_layer', layerName: 'Card', name: 'Renamed', isVisible: false },
    ]);
    expect(ops).toHaveLength(2);
    expect(ops.map((op) => sentOperations.get(op))).toEqual([
      { index: 0, type: 'update_layer' },
      { index: 0, type: 'update_layer' },
    ]);
    const layer = applyAuthoringOperations(initial, ops).project.compositions[0]!.layers[0]!;
    expect(layer).toMatchObject({ name: 'Renamed', isVisible: false });
  });

  it('uses the selected composition and reserves IDs for create then update', () => {
    const initial = project();
    const second = structuredClone(initial.compositions[0]!);
    second.id = 'second';
    initial.compositions.push(second);
    const ops = normalizeOperationSelectors(
      initial,
      [
        { type: 'add_layer', kind: 'text', name: 'Title' },
        { type: 'update_element', layerName: 'Title', patch: { content: 'Hello' } },
      ],
      second.id,
    );
    const result = applyAuthoringOperations(initial, ops);
    const added = result.project.compositions.find((composition) => composition.id === second.id)!
      .layers[0]!;
    expect(result.project.compositions[0]!.layers).toHaveLength(0);
    expect(added.element).toMatchObject({ type: 'text', content: 'Hello' });
    expect(
      result.summary.generatedIds.some(
        (entry) => entry.id === added.id && entry.operationIndex === 0,
      ),
    ).toBe(true);
  });

  it('rejects a stale target without changing the project', () => {
    const initial = project();
    expect(() =>
      normalizeOperationSelectors(initial, [
        { type: 'add_layer', kind: 'rectangle', name: 'Card' },
        { type: 'update_element', layerId: 'stale-id', patch: { fill: '#f00' } },
      ]),
    ).toThrow(/Operation 1:/);
    expect(initial.compositions[0]!.layers).toHaveLength(0);
  });

  it('keeps an explicit text fill and still supports color-only updates', () => {
    const original = project();
    const withTitle = applyAuthoringOperations(
      original,
      normalizeOperationSelectors(original, [
        { type: 'add_layer', kind: 'text', name: 'Title' },
        {
          type: 'update_element',
          layerName: 'Title',
          patch: { color: '#00ff00', fill: '#ff0000' },
        },
      ]),
    ).project;
    expect(withTitle.compositions[0]!.layers[0]!.element).toMatchObject({ fill: '#ff0000' });
    const recolored = applyAuthoringOperations(
      withTitle,
      normalizeOperationSelectors(withTitle, [
        { type: 'update_element', layerName: 'Title', patch: { color: '#0000ff' } },
      ]),
    ).project;
    expect(recolored.compositions[0]!.layers[0]!.element).toMatchObject({ fill: '#0000ff' });
  });

  it('rejects ineffective fields, including a layer created earlier in the batch', () => {
    const initial = project();
    expect(() =>
      normalizeOperationSelectors(initial, [
        { type: 'add_layer', kind: 'text', name: 'Title' },
        { type: 'update_element', layerName: 'Title', patch: { text: 'Hello' } },
      ]),
    ).toThrow(/Operation 1:.*content/);
    expect(initial.compositions[0]!.layers).toHaveLength(0);
    expect(() =>
      normalizeOperationSelectors(initial, [
        { type: 'add_layer', kind: 'rectangle', element: { color: '#f00' } },
      ]),
    ).toThrow(/Operation 0:.*fill/);
  });
});
