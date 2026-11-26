/** A JSON primitive: what `JSON.parse` returns for a leaf. */
export type JsonPrimitive = string | number | boolean | null;

/** Any JSON value. Mirrors kotlinx.serialization's `JsonElement`. */
export type JsonValue = JsonPrimitive | JsonArray | JsonObject;

/** A JSON array. Mirrors `JsonArray`. */
export type JsonArray = JsonValue[];

/** A JSON object. Mirrors `JsonObject`. */
export interface JsonObject {
  [key: string]: JsonValue;
}
