// Schemas are generated from the pinned Pydantic agent definitions.
import schemas from './agents.schema.json' with { type: 'json' };
export const agentSchemas = schemas;

import definitions from './agents.definitions.json' with { type: 'json' };
export const agentDefinitions = definitions;
