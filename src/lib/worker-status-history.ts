interface HistoryEvent { id: string; action: string; details: Record<string, any>; occurred_at: string; actorName?: string }
export function workerProblemRecords(events: HistoryEvent[]) {
  return events.flatMap((entry, index) => {
    if (entry.action !== 'report_problem') return [];
    const nextReport = events.findIndex((next, nextIndex) => nextIndex > index && next.action === 'report_problem');
    const following = events.slice(index + 1, nextReport < 0 ? undefined : nextReport);
    const resolution = following.find(next => ['solve', 'unsolved', 'CONTRACT_RETURNED'].includes(next.action));
    return [{ id: entry.id, description: entry.details.notes || entry.details.input?.notes, supporting_notes: entry.details.supportingNotes || null, reported_at: entry.occurred_at, reportedBy: entry.actorName, decision: resolution ? resolution.action === 'solve' ? 'solved' : 'unsolved' : null, resolution_notes: following.filter(next => ['add_note', 'solve', 'unsolved', 'CONTRACT_RETURNED'].includes(next.action)).map(next => next.details.notes || next.details.input?.notes).filter(Boolean).join('\n'), resolved_at: resolution?.occurred_at || null, resolvedBy: resolution?.actorName || null }];
  });
}
