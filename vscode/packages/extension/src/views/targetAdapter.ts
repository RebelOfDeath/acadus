import type { ExpTarget, ExpTargetCheck, ExpTargetList } from '@acadus/core';
import type { TargetCheckResult, TargetInfo, TargetList } from '../forms/targets';

/** The target of core as the target picker of the forms shows it. */
export function toTargetInfo(target: ExpTarget): TargetInfo {
  return {
    name: target.name,
    valid: target.valid,
    isDefault: target.isDefault,
    implicit: target.implicit,
    summary: [target.host, target.scheduler, target.env].filter((part) => part !== '').join(', '),
    problems: target.problems,
  };
}

/** The list of core as the picker takes it. `preselected` is the one acadus-exp prefers: the default, else the first valid. */
export function toTargetList(list: ExpTargetList): TargetList {
  const targets = list.targets.map(toTargetInfo);
  return {
    targets,
    preselected: targets.find((t) => t.valid && t.isDefault) ?? targets.find((t) => t.valid),
    error: list.error ?? null,
  };
}

export function toCheckResult(check: ExpTargetCheck): TargetCheckResult {
  return {
    ok: check.error === undefined || check.error === null ? check.failed === 0 : false,
    error: check.error ?? null,
    failed: check.failed,
    target: check.target,
    checks: check.checks,
  };
}
