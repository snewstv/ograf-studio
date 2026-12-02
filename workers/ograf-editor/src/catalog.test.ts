import { describe, expect, test } from 'bun:test';
import * as z from 'zod/v4';
import { authoringOperationSchema } from '../../../packages/agent-tools/src/schemas';
import { getAuthoringCapabilities } from '../../../packages/agent-tools/src/discovery';
import { MCP_OPERATION_TYPES, MCP_TOOL_NAMES, MCP_TOOL_SCHEMAS } from './catalog';

describe('live authoring discovery', () => {
  test('worker vocabulary matches every canonical discriminator, including enum variants', () => {
    const canonical = authoringOperationSchema.options
      .flatMap((option) => {
        const discriminator = z.toJSONSchema(option.shape.type);
        return 'const' in discriminator ? [discriminator.const] : (discriminator.enum ?? []);
      })
      .sort();
    expect([...MCP_OPERATION_TYPES]).toEqual(canonical);
    expect(MCP_TOOL_NAMES).toHaveLength(14);
    const operations = MCP_TOOL_SCHEMAS.ograf_apply_operations.properties as {
      operations: { items: { properties: { type: { enum: readonly string[] } } } };
    };
    expect(operations.operations.items.properties.type.enum).toEqual(canonical);
  });
  test('returns compact capabilities and only requested canonical operation schemas', () => {
    const compact = getAuthoringCapabilities();
    expect(compact.operationTypes).toEqual(MCP_OPERATION_TYPES);
    expect(compact).not.toHaveProperty('operationSchemas');
    expect(JSON.stringify(compact).length).toBeLessThan(10000);
    const result = getAuthoringCapabilities({ operationTypes: ['add_layer', 'update_transform'] });
    expect(Object.keys(result.operationSchemas ?? {})).toEqual(['add_layer', 'update_transform']);
    const addLayer = result.operationSchemas?.add_layer as {
      properties: { type: { const: string }; kind: unknown };
      required: string[];
    };
    expect(addLayer.properties.type.const).toBe('add_layer');
    expect(addLayer.properties.kind).toBeDefined();
    expect(addLayer.required).toContain('kind');
    expect(() => getAuthoringCapabilities({ operationTypes: ['not_an_operation'] })).toThrow(
      'not_an_operation',
    );
  });
});
