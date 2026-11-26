import { readFileSync } from 'node:fs';
import { fixturePath } from '@acadus/test-fixtures';

type Json = unknown;
type Obj = Record<string, unknown>;

function isObj(value: Json): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates JSON against the part of JSON Schema 2020-12 that acadus-exp's implementation record schema uses:
 * `$ref` into `$defs`, `type`, `const`, `enum`, `pattern`, `minLength`, `maxLength`, `minimum`, `maxItems`,
 * `required`, `properties`, `items`, `oneOf`, and `allOf` with `if` and `then`. Any other keyword fails the
 * check, so a schema change in acadus-exp cannot pass unnoticed. Kotlin: `SchemaCheck`.
 */
export class SchemaCheck {
  private static readonly KNOWN = new Set([
    '$schema',
    '$id',
    'title',
    'description',
    'type',
    'required',
    'properties',
    'items',
    'enum',
    'const',
    'pattern',
    'minLength',
    'maxLength',
    'minimum',
    'maxItems',
    'oneOf',
    'allOf',
    'if',
    'then',
    '$ref',
    '$defs',
  ]);

  constructor(private readonly root: Obj) {}

  static implementationRecord(): SchemaCheck {
    const file = fixturePath('implementation', 'implementation-1.schema.json');
    return new SchemaCheck(JSON.parse(readFileSync(file, 'utf8')) as Obj);
  }

  validate(value: Json): string[] {
    const errors: string[] = [];
    this.check(this.root, value, '$', errors);
    return errors;
  }

  private resolve(ref: string): Obj {
    if (!ref.startsWith('#/')) throw new Error(`unsupported $ref ${ref}`);
    let node: Json = this.root;
    for (const part of ref.slice(2).split('/')) {
      if (!isObj(node) || node[part] === undefined) throw new Error(`no ${ref}`);
      node = node[part];
    }
    if (!isObj(node)) throw new Error(`no ${ref}`);
    return node;
  }

  private matches(type: string, value: Json): boolean {
    switch (type) {
      case 'object':
        return isObj(value);
      case 'array':
        return Array.isArray(value);
      case 'string':
        return typeof value === 'string';
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value);
      case 'null':
        return value === null;
      default:
        return false;
    }
  }

  private check(schema: Obj, value: Json, path: string, errors: string[]): void {
    const unknown = Object.keys(schema).filter((key) => !SchemaCheck.KNOWN.has(key));
    if (unknown.length > 0)
      errors.push(`${path}: the checker does not support ${unknown.join(', ')}`);
    if (typeof schema['$ref'] === 'string')
      this.check(this.resolve(schema['$ref']), value, path, errors);
    if (schema['type'] !== undefined) {
      const types = (Array.isArray(schema['type']) ? schema['type'] : [schema['type']]) as string[];
      if (!types.some((type) => this.matches(type, value))) {
        errors.push(`${path}: expected ${types.join(' or ')}`);
        return;
      }
    }
    if ('const' in schema && JSON.stringify(schema['const']) !== JSON.stringify(value)) {
      errors.push(`${path}: must be ${JSON.stringify(schema['const'])}`);
    }
    if (Array.isArray(schema['enum']) && !schema['enum'].some((e) => e === value)) {
      errors.push(`${path}: not one of ${JSON.stringify(schema['enum'])}`);
    }
    if (typeof value === 'string') {
      if (typeof schema['pattern'] === 'string' && !new RegExp(schema['pattern']).test(value)) {
        errors.push(`${path}: '${value}' does not match ${schema['pattern']}`);
      }
      if (typeof schema['minLength'] === 'number' && value.length < schema['minLength']) {
        errors.push(`${path}: shorter than ${schema['minLength']}`);
      }
      if (typeof schema['maxLength'] === 'number' && value.length > schema['maxLength']) {
        errors.push(`${path}: longer than ${schema['maxLength']}`);
      }
    }
    if (
      typeof value === 'number' &&
      typeof schema['minimum'] === 'number' &&
      value < schema['minimum']
    ) {
      errors.push(`${path}: below ${schema['minimum']}`);
    }
    if (Array.isArray(value)) {
      if (typeof schema['maxItems'] === 'number' && value.length > schema['maxItems']) {
        errors.push(`${path}: more than ${schema['maxItems']} items`);
      }
      if (isObj(schema['items'])) {
        const items = schema['items'];
        value.forEach((item: Json, i) => this.check(items, item, `${path}[${i}]`, errors));
      }
    }
    if (isObj(value)) {
      if (Array.isArray(schema['required'])) {
        for (const key of schema['required'] as string[]) {
          if (!(key in value)) errors.push(`${path}: missing ${key}`);
        }
      }
      if (isObj(schema['properties'])) {
        for (const [key, sub] of Object.entries(schema['properties'])) {
          if (key in value && isObj(sub)) this.check(sub, value[key], `${path}.${key}`, errors);
        }
      }
    }
    if (Array.isArray(schema['oneOf'])) {
      const passing = (schema['oneOf'] as Obj[]).filter((alt) => {
        const sub: string[] = [];
        this.check(alt, value, path, sub);
        return sub.length === 0;
      }).length;
      if (passing !== 1) errors.push(`${path}: matches ${passing} of the oneOf alternatives`);
    }
    if (Array.isArray(schema['allOf'])) {
      for (const part of schema['allOf'] as Obj[]) {
        if (isObj(part['if'])) {
          const sub: string[] = [];
          this.check(part['if'], value, path, sub);
          if (sub.length === 0 && isObj(part['then']))
            this.check(part['then'], value, path, errors);
        } else {
          this.check(part, value, path, errors);
        }
      }
    }
  }
}
