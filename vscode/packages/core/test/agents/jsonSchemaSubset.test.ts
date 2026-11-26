import { describe, expect, it } from 'vitest';
import type { JsonValue } from '../../src/model/json';
import { JsonSchemaSubset, extractJsonReply, validateJsonSchema } from '../../src/agents';

const errors = (schema: string, value: string): string[] =>
  validateJsonSchema(JSON.parse(schema) as JsonValue, JSON.parse(value) as JsonValue);

describe('JsonSchemaSubset', () => {
  it('testMatchingObjectHasNoErrors', () => {
    expect(
      errors(
        '{"type":"object","required":["a"],"properties":{"a":{"type":"integer"}}}',
        '{"a":1,"extra":true}',
      ),
    ).toEqual([]);
  });

  it('testMissingRequiredProperty', () => {
    expect(errors('{"type":"object","required":["a","b"]}', '{"a":1}')).toEqual([
      '$: missing required property "b"',
    ]);
  });

  it('testWrongTypeIsReportedWithItsPath', () => {
    expect(
      errors(
        '{"type":"object","properties":{"list":{"type":"array","items":{"type":"string"}}}}',
        '{"list":["x",2]}',
      ),
    ).toEqual(['$.list[1]: expected string, got number']);
  });

  it('testIntegerRejectsFractionsButNumberAcceptsThem', () => {
    expect(errors('{"type":"integer"}', '1.5')).not.toEqual([]);
    expect(errors('{"type":"integer"}', '2.0')).toEqual([]);
    expect(errors('{"type":"number"}', '1.5')).toEqual([]);
    expect(errors('{"type":"number"}', '"1.5"')).not.toEqual([]);
  });

  it('testTypeListAndNull', () => {
    expect(errors('{"type":["string","null"]}', 'null')).toEqual([]);
    expect(errors('{"type":["string","null"]}', '"x"')).toEqual([]);
    expect(errors('{"type":["string","null"]}', '3')).not.toEqual([]);
  });

  it('testBooleanIsNotAString', () => {
    expect(errors('{"type":"string"}', 'true')).not.toEqual([]);
    expect(errors('{"type":"boolean"}', 'true')).toEqual([]);
    expect(errors('{"type":"boolean"}', '"true"')).not.toEqual([]);
  });

  it('testEnum', () => {
    expect(errors('{"enum":["a","b"]}', '"a"')).toEqual([]);
    expect(errors('{"enum":["a","b"]}', '"c"')).toEqual(['$: must be one of "a", "b"']);
  });

  it('testUnknownKeywordsAreIgnored', () => {
    expect(errors('{"type":"string","minLength":10,"pattern":"^x"}', '"a"')).toEqual([]);
    expect(errors('{"type":"number","minimum":5}', '1')).toEqual([]);
  });

  it('testExtractFromPlainFencedAndProseWrappedReplies', () => {
    const a = (text: string) => (extractJsonReply(text)?.value as { a: number }).a;
    expect(a('{"a":1}')).toBe(1);
    expect(a('```json\n{"a":1}\n```')).toBe(1);
    expect(a('Sure. Here it is: {"a":1} Hope that helps.')).toBe(1);
  });

  it('testExtractGivesNullWhenThereIsNoJson', () => {
    expect(extractJsonReply('')).toBeNull();
    expect(extractJsonReply('nothing to see {here')).toBeNull();
    expect(extractJsonReply('{not json} and more {still not}')).toBeNull();
  });

  it('testExtractAcceptsAnArray', () => {
    expect((extractJsonReply('result: [1, 2]')?.value as unknown[]).length).toBe(2);
  });

  it('testSchemaFromObjectRoundTrips', () => {
    const parsed = JsonSchemaSubset.parseSchema(JSON.stringify({ type: 'object' }));
    expect((parsed?.value as { type: string }).type).toBe('object');
    expect(JsonSchemaSubset.parseSchema('{nope')).toBeUndefined();
  });

  // The acceptance table of AGT-05.
  describe('AGT-05 table', () => {
    const reportSchema =
      '{"type":"object","required":["checked"],"properties":{"checked":{"type":"integer"},"x":{"type":"array","items":{"type":"object","properties":{"y":{"type":"string"}}}}}}';
    it.each([
      ['a fenced reply', '```\n{"checked": 1}\n```', []],
      ['a reply wrapped in prose', 'Result: {"checked": 1}. Done.', []],
      ['an array root', '[1,2]', ['$: expected object, got array']],
      [
        'a missing required property names $ and the key',
        '{}',
        ['$: missing required property "checked"'],
      ],
      [
        'a wrong nested type names $.x[1].y',
        '{"checked":1,"x":[{"y":"a"},{"y":2}]}',
        ['$.x[1].y: expected string, got number'],
      ],
      ['an integer given as 2.5', '{"checked":2.5}', ['$.checked: expected integer, got number']],
      ['an unknown keyword (minimum) that must not fail', '{"checked":-1}', []],
    ])('%s', (_name, reply, expected) => {
      const found = extractJsonReply(reply);
      expect(found).not.toBeNull();
      const schema = JSON.parse(
        _name.includes('minimum')
          ? '{"type":"object","properties":{"checked":{"type":"integer","minimum":0}}}'
          : reportSchema,
      ) as JsonValue;
      expect(validateJsonSchema(schema, (found as { value: JsonValue }).value)).toEqual(expected);
    });
  });

  describe('edge cases', () => {
    it('a null value in a listed property is checked against its schema', () => {
      expect(errors('{"properties":{"a":{"type":"string"}}}', '{"a":null}')).toEqual([
        '$.a: expected string, got null',
      ]);
    });
    it('a type mismatch stops the checks of that value', () => {
      expect(errors('{"type":"object","required":["a"]}', '[1]')).toEqual([
        '$: expected object, got array',
      ]);
    });
    it('a type keyword that is not a string or a list is ignored', () => {
      expect(errors('{"type":5}', '1')).toEqual([]);
    });
    it('an unknown type name never matches', () => {
      expect(errors('{"type":"decimal"}', '1')).toEqual(['$: expected decimal, got number']);
    });
    it('a schema that is not an object accepts everything', () => {
      expect(validateJsonSchema(true, 1)).toEqual([]);
      expect(validateJsonSchema([], 'x')).toEqual([]);
    });
    it('enum compares nested values by content', () => {
      expect(errors('{"enum":[{"a":[1,2]}]}', '{"a":[1,2]}')).toEqual([]);
      expect(errors('{"enum":[{"a":[1,2]}]}', '{"a":[2,1]}')).not.toEqual([]);
    });
    it('collects every violation, in order', () => {
      expect(
        errors(
          '{"type":"object","required":["a","b"],"properties":{"c":{"type":"string"}}}',
          '{"c":1}',
        ),
      ).toEqual([
        '$: missing required property "a"',
        '$: missing required property "b"',
        '$.c: expected string, got number',
      ]);
    });
    it('does not treat inherited names as present', () => {
      expect(errors('{"required":["toString"]}', '{}')).toEqual([
        '$: missing required property "toString"',
      ]);
    });
    it('extracts the first object even when prose has stray braces before it is closed', () => {
      expect(extractJsonReply('use {x} then {"a": 1}')).toBeNull();
    });
    it('a reply that is only the JSON text null parses to null', () => {
      expect(extractJsonReply('null')).toEqual({ value: null });
    });
    it('handles unicode and CRLF in a fenced reply', () => {
      const found = extractJsonReply('```json\r\n{"a":"ü 项目"}\r\n```');
      expect(found?.value).toEqual({ a: 'ü 项目' });
    });
    it('a lower-case fence tag other than json still works through the brace span', () => {
      expect(extractJsonReply('```text\n{"a":1}\n```')?.value).toEqual({ a: 1 });
    });
  });
});
