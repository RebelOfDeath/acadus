import {
  checkPassed,
  type ExpTarget,
  type ExpTargetCheck,
  type ExpTargetList,
  preselectedTarget,
} from '@acadus/core';
import type { TargetCheckResult, TargetInfo, TargetList } from '../forms';

function info(target: ExpTarget): TargetInfo {
  return {
    name: target.name,
    valid: target.valid,
    isDefault: target.isDefault,
    implicit: target.implicit,
    summary: [target.host, target.scheduler, target.env].filter((part) => part !== '').join(', '),
    problems: target.problems,
  };
}

/**
 * The target list of core as the target picker of the forms takes it. The preselected entry is the one
 * acadus-exp prefers (the default target, else the first valid one); the picker's own rule puts the last
 * choice for the producer ahead of it.
 */
export function toTargetList(list: ExpTargetList): TargetList {
  const targets = list.targets.map(info);
  const preferred = preselectedTarget(list);
  return {
    targets,
    preselected: preferred ? targets.find((t) => t.name === preferred.name) : undefined,
    error: list.error ?? null,
  };
}

/** A `targets check` answer as the picker shows it. */
export function toCheckResult(check: ExpTargetCheck): TargetCheckResult {
  return {
    ok: checkPassed(check),
    error: check.error ?? null,
    failed: check.failed,
    target: check.target,
    checks: check.checks,
  };
}
