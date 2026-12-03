export type IntakeScopeSelection = { capabilities: string[]; textOnly: boolean };

const executionCapabilities = new Set(['externalActions', 'contentPublishing', 'codeExecution', 'credentialAccess', 'payments', 'codeOrPayment', 'irreversibleActions']);

export function intakeScopeError(selection: IntakeScopeSelection): string {
  if (selection.textOnly && selection.capabilities.some(id => executionCapabilities.has(id))) return '“没有对外执行权限”与已选择的执行功能冲突，请重新确认功能权限。';
  return !selection.capabilities.length && !selection.textOnly ? '请选择实际能力，或确认目前只生成内容、不调用外部工具。' : '';
}

// Both a direct choice and a confirmed description clue are customer selections.
// They must obey the same mutually exclusive no-external-execution declaration.
export function chooseIntakeCapability(selection: IntakeScopeSelection, id: string, checked: boolean): IntakeScopeSelection {
  return {
    capabilities: checked ? [...new Set([...selection.capabilities, id])] : selection.capabilities.filter(value => value !== id),
    textOnly: checked && executionCapabilities.has(id) ? false : selection.textOnly,
  };
}

export function chooseTextOnly(selection: IntakeScopeSelection, checked: boolean): IntakeScopeSelection {
  return { capabilities: checked ? selection.capabilities.filter(id => !executionCapabilities.has(id)) : [...selection.capabilities], textOnly: checked };
}
