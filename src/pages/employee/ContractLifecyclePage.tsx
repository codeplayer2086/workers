import { Navigate, useSearchParams } from 'react-router-dom';
import { LIFECYCLE_STATUSES, type LifecycleStatus } from '../../lib/contract-lifecycle';

// Preserve saved lifecycle links while bringing staff into the shared directory.
export function ContractLifecyclePage() {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  const stage = params.get('status');
  next.delete('status'); next.delete('page');
  next.set('lifecycle', LIFECYCLE_STATUSES.includes(stage as LifecycleStatus) ? stage! : 'contacted');
  if (!next.has('sort')) next.set('sort', 'deadline');
  if (!next.has('direction')) next.set('direction', 'asc');
  return <Navigate to={`/employee/workers?${next}`} replace />;
}
