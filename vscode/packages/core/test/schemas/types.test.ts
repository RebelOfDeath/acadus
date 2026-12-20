import { describe, expectTypeOf, it } from 'vitest';
import type {
  AgentJobRecord,
  ArtifactDecl,
  Binding,
  Fingerprint,
  ImplementationRecord,
  ImplementationSummaryFile,
  Producer,
  RunRecord,
  TrackedReference,
} from '../../src/model';
import type {
  AgentJobRecordFile,
  FingerprintEntry,
  GraphBindingEntry,
  GraphProducerEntry,
  ImplementationRecordFile,
  ImplementationSummaryFileData,
  RunRecordV2File,
  TrackedReferenceFile,
} from '../../src/schemas';

/**
 * The output type of each schema must be usable as the model type: a value the schema returns
 * is assignable to the model. (The reverse is not asserted: schemas keep unknown keys.)
 */
function assignable<Model, Output extends Model>(): Output | undefined {
  return undefined;
}

describe('schema outputs are assignable to the model types', () => {
  it('run record', () => {
    assignable<RunRecord, RunRecordV2File>();
  });
  it('agent job record', () => {
    expectTypeOf<AgentJobRecordFile>().toExtend<AgentJobRecord>();
  });
  it('implementation record', () => {
    assignable<ImplementationRecord, ImplementationRecordFile>();
  });
  it('implementation summary', () => {
    expectTypeOf<ImplementationSummaryFileData>().toExtend<ImplementationSummaryFile>();
  });
  it('tracked reference', () => {
    expectTypeOf<TrackedReferenceFile>().toExtend<TrackedReference>();
  });
  it('fingerprint, binding, producer', () => {
    expectTypeOf<FingerprintEntry>().toExtend<Fingerprint>();
    expectTypeOf<GraphBindingEntry>().toExtend<Binding>();
    expectTypeOf<GraphProducerEntry>().toExtend<Producer>();
  });
  it('artifact declaration inside a graph producer', () => {
    expectTypeOf<GraphProducerEntry['artifacts'][number]>().toExtend<ArtifactDecl>();
  });
});
