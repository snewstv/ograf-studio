import * as z from 'zod/v4';
import { authoringOperationSchema } from './schemas';

function operationVariants() {
  return new Map(
    authoringOperationSchema.options.flatMap((variant) => {
      const discriminator = variant.shape.type;
      const names =
        discriminator instanceof z.ZodLiteral ? [...discriminator.values] : discriminator.options;
      return names.map((name) => [String(name), variant] as const);
    }),
  );
}
const variants = operationVariants();
export const authoringOperationTypes = [...variants.keys()].sort();

/** Compact discovery by default; JSON schemas are generated only for requested operations. */
export function getAuthoringCapabilities(args: { operationTypes?: string[] } = {}) {
  const requested = args.operationTypes ?? [];
  if (requested.length > 8) throw new Error('Request at most eight operation schemas at once.');
  const operationSchemas: Record<string, unknown> = {};
  for (const name of new Set(requested)) {
    const variant = variants.get(name);
    if (!variant) throw new Error(`Unknown authoring operation types: ${name}`);
    const schema = z.toJSONSchema(variant, { target: 'draft-7', unrepresentable: 'any' });
    // Some canonical variants share a discriminator enum. Restrict the returned
    // schema to the particular operation requested by the caller.
    if (schema.properties && typeof schema.properties === 'object') {
      schema.properties.type = { const: name };
    }
    if (name === 'update_element') {
      schema.examples = [
        {
          type: name,
          layerId: '<id from query_scene>',
          patch: { content: 'Evening news', fontSize: 72 },
        },
        { type: name, layerNamePattern: 'Card*', patch: { fill: '#1854ac' } },
      ];
    }
    if (name === 'add_layer') {
      schema.examples = [
        { type: name, kind: 'text', name: 'Headline', element: { content: 'Evening news' } },
        {
          type: name,
          kind: 'rectangle',
          name: 'Card',
          transform: { x: 40, y: 60, width: 700, height: 120 },
          element: { fill: '#1854ac' },
        },
      ];
    }
    operationSchemas[name] = schema;
  }
  return {
    protocolVersion: 1,
    defaultSessionId: 'editor',
    operationTypes: authoringOperationTypes,
    resources: {
      project: 'Use ograf_get_project with include and tracks to select project sections.',
      scene: 'Use ograf_query_scene and ograf_inspect_scene to inspect composition layers and IDs.',
      timeline: 'Use ograf_get_timeline and ograf_sample_tracks to inspect animation.',
      operationSchemas:
        'Request operationTypes to retrieve canonical JSON schemas for selected operations.',
    },
    ...(requested.length ? { operationSchemas } : {}),
  };
}
