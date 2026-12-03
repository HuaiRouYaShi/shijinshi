"use client";
import type { DemoProject } from '../../lib/platform-demo';
import { defaultRuntimeChoices, readRuntimeChoices, type RuntimeChoices } from '../../lib/runtime-flow';
import useRuntimeSession from './useRuntimeSession';

export default function useRuntimeChoices(project: DemoProject, mode: 'api' | 'example') {
  const target = project.runtimeTarget;
  const key = `shijinshi-runtime-choice-v1:${JSON.stringify([project.id, mode, target?.reference, target?.version])}`;
  const [saved, save] = useRuntimeSession(key);
  let choices = defaultRuntimeChoices();
  try { choices = readRuntimeChoices(JSON.parse(saved || 'null')); } catch { /* Ignore a malformed navigation record. */ }
  const update = (change: Partial<RuntimeChoices>) => save(JSON.stringify(readRuntimeChoices({ ...choices, ...change })));
  return [choices, update] as const;
}
