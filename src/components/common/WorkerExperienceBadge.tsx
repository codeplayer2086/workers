export function WorkerExperienceBadge({ years, language = 'EN' }: { years: number; language?: 'EN' | 'AR' }) {
  const hasExperience = years > 0;
  const labels = language === 'AR' ? { old: 'مع خبرة', new: 'بدون خبرة' } : { old: 'Old', new: 'New' };

  return (
    <span
      className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
        hasExperience ? 'bg-indigo-100 text-indigo-800' : 'bg-emerald-100 text-emerald-800'
      }`}
    >
      {hasExperience ? labels.old : labels.new}
    </span>
  );
}
