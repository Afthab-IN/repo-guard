import type { CheckStatus } from '../../core/types';

export const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: 'Pass',
  fail: 'Fail',
  'needs-token': 'Needs token',
  'no-access': 'No access',
  'n/a': 'Not applicable',
  error: 'Error',
};
