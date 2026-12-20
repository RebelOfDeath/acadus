import { describe, expect, it } from 'vitest';
import {
  PERSONAL_ZOTERO_LIBRARY,
  parseZoteroCollections,
  parseZoteroGroup,
  parseZoteroGroupList,
  parseZoteroItems,
  ZoteroParseError,
} from '../../src';

const library = PERSONAL_ZOTERO_LIBRARY;

describe('ZoteroItemParser', () => {
  it('parses items using the meta creatorSummary when present', () => {
    const body = JSON.stringify([
      {
        key: 'ABCD1234',
        meta: { creatorSummary: 'Smith and Doe' },
        data: {
          itemType: 'journalArticle',
          title: 'A Study of Things',
          date: '2020-03-01',
          DOI: '10.1000/xyz',
          creators: [{ creatorType: 'author', firstName: 'Jane', lastName: 'Smith' }],
        },
      },
    ]);
    const items = parseZoteroItems(body, library);
    expect(items).toEqual([
      {
        key: 'ABCD1234',
        itemType: 'journalArticle',
        title: 'A Study of Things',
        creatorSummary: 'Smith and Doe',
        date: '2020-03-01',
        doi: '10.1000/xyz',
        library,
      },
    ]);
  });

  it('falls back to summarizing creators when meta creatorSummary is blank', () => {
    const body = JSON.stringify([
      {
        key: 'EFGH5678',
        meta: { creatorSummary: '' },
        data: {
          itemType: 'book',
          title: 'Untitled',
          date: '',
          creators: [
            { creatorType: 'author', firstName: 'Jane', lastName: 'Smith' },
            { creatorType: 'author', firstName: 'John', lastName: 'Doe' },
          ],
        },
      },
    ]);
    expect(parseZoteroItems(body, library)[0]?.creatorSummary).toBe('Jane Smith, John Doe');
  });

  it('ignores entries with a blank key', () => {
    expect(parseZoteroItems('[{"key": "", "data": {"title": "No key"}}]', library)).toEqual([]);
    expect(
      parseZoteroItems('[{"key": "  ", "data": {}}, {"data": {"title": "x"}}]', library),
    ).toEqual([]);
  });

  it('parses an empty result list', () => {
    expect(parseZoteroItems('[]', library)).toEqual([]);
  });

  describe('edge cases', () => {
    it('ignores unknown fields and defaults missing ones to empty strings', () => {
      const items = parseZoteroItems(
        '[{"key":"K","extra":{"x":1},"data":{"title":"T","tags":[1,2]}}]',
        library,
      );
      expect(items[0]).toEqual({
        key: 'K',
        itemType: '',
        title: 'T',
        creatorSummary: '',
        date: '',
        doi: '',
        library,
      });
    });

    it('uses a single-name creator (an institution) as it is', () => {
      const body =
        '[{"key":"K","data":{"creators":[{"name":"WHO"},{"firstName":"A","lastName":"B"},{"lastName":"Only"}]}}]';
      expect(parseZoteroItems(body, library)[0]?.creatorSummary).toBe('WHO, A B, Only');
    });

    it('keeps unicode text', () => {
      const body = JSON.stringify([{ key: 'K', data: { title: 'Über 😀 项目' } }]);
      expect(parseZoteroItems(body, library)[0]?.title).toBe('Über 😀 项目');
    });

    it('throws for malformed JSON and for a body that is not an array', () => {
      expect(() => parseZoteroItems('not json', library)).toThrow(ZoteroParseError);
      expect(() => parseZoteroItems('{"key":"K"}', library)).toThrow(ZoteroParseError);
      expect(() => parseZoteroItems('', library)).toThrow(ZoteroParseError);
    });

    it('throws for a field of the wrong type, as the Kotlin decoder does', () => {
      expect(() => parseZoteroItems('[{"key":"K","data":{"title":5}}]', library)).toThrow(
        ZoteroParseError,
      );
      expect(() => parseZoteroItems('[{"key":null}]', library)).toThrow(ZoteroParseError);
      expect(() => parseZoteroItems('[{"key":"K","data":[]}]', library)).toThrow(ZoteroParseError);
      expect(() => parseZoteroItems('["x"]', library)).toThrow(ZoteroParseError);
    });

    it('checks the types of an entry that is dropped for its blank key', () => {
      expect(() => parseZoteroItems('[{"key":"","data":{"title":5}}]', library)).toThrow(
        ZoteroParseError,
      );
    });

    it('stamps every item with the library it was asked for', () => {
      const group = { id: '42', name: 'G', isGroup: true };
      expect(parseZoteroItems('[{"key":"K"}]', group)[0]?.library).toBe(group);
    });
  });
});

describe('ZoteroCollectionParser', () => {
  it('parses key and name pairs', () => {
    const body = JSON.stringify([
      { key: 'AAAA', data: { name: 'Machine Learning', parentCollection: false } },
      { key: 'BBBB', data: { name: 'Reinforcement Learning', parentCollection: 'AAAA' } },
    ]);
    expect(parseZoteroCollections(body)).toEqual([
      ['AAAA', 'Machine Learning'],
      ['BBBB', 'Reinforcement Learning'],
    ]);
  });

  it('ignores entries with a blank key', () => {
    expect(parseZoteroCollections('[{"key": "", "data": {"name": "No key"}}]')).toEqual([]);
  });

  it('parses an empty result list', () => {
    expect(parseZoteroCollections('[]')).toEqual([]);
  });

  it('defaults a missing name to an empty string and throws on malformed JSON', () => {
    expect(parseZoteroCollections('[{"key":"A"}]')).toEqual([['A', '']]);
    expect(() => parseZoteroCollections('[{')).toThrow(ZoteroParseError);
  });
});

describe('ZoteroGroupParser', () => {
  it('parses a list of groups and drops id 0', () => {
    const body =
      '[{"id": 42, "data": {"name": "Some Group"}}, {"id": 0, "data": {"name": "x"}}, {"data": {"name": "no id"}}]';
    expect(parseZoteroGroupList(body)).toEqual([['42', 'Some Group']]);
  });

  it('parses one group, and gives undefined for anything that does not parse', () => {
    expect(parseZoteroGroup('{"id": 99, "data": {"name": "Manual Group"}}')).toEqual([
      '99',
      'Manual Group',
    ]);
    expect(parseZoteroGroup('{"id": 0}')).toBeUndefined();
    expect(parseZoteroGroup('nope')).toBeUndefined();
    expect(parseZoteroGroup('[]')).toBeUndefined();
    expect(parseZoteroGroup('{"id": "99"}')).toBeUndefined();
    expect(parseZoteroGroup('{"id": 9.5}')).toBeUndefined();
  });

  it('gives an empty name when the data has none', () => {
    expect(parseZoteroGroupList('[{"id": 7}]')).toEqual([['7', '']]);
  });

  it('throws for a list that is not an array', () => {
    expect(() => parseZoteroGroupList('{"id":1}')).toThrow(ZoteroParseError);
  });
});
