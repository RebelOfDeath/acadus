import { describe, expect, it } from 'vitest';
import { resultShapeProblems } from './resultShape';

describe('resultShape helper', () => {
  it('accepts a result with exactly the fields and flags extras, gaps and wrong types', () => {
    const good = {
      matching: 0,
      unreadable: 0,
      jobs: [],
    };
    expect(resultShapeProblems('acadus_agent_jobs', good)).toEqual([]);
    expect(resultShapeProblems('acadus_agent_jobs', { ...good, extra: 1 })).toEqual([
      'acadus_agent_jobs.extra: not a field of #/types/AgentJobsReport',
    ]);
    expect(resultShapeProblems('acadus_agent_jobs', { matching: 0, jobs: [] })).toEqual([
      'acadus_agent_jobs.unreadable: missing',
    ]);
    expect(resultShapeProblems('acadus_agent_jobs', { ...good, matching: '0' })).toEqual([
      'acadus_agent_jobs.matching: expected an integer',
    ]);
    expect(resultShapeProblems('acadus_read_run_log', 'text')).toEqual([]);
    expect(resultShapeProblems('acadus_read_run_log', { a: 1 })).toHaveLength(1);
  });
});
