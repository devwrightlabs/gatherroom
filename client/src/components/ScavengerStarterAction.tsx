import type { ScavengerItem } from '../utils/api';
import { hasMissingStarterChallenges } from '../utils/scavenger';

interface Props {
  challenges: readonly ScavengerItem[];
  saving: boolean;
  onAdd: () => void;
}

export function ScavengerStarterAction({ challenges, saving, onAdd }: Props) {
  if (!hasMissingStarterChallenges(challenges)) return null;
  return (
    <div>
      <button
        type="button"
        disabled={saving}
        onClick={onAdd}
        className="inline-flex min-h-[44px] min-w-[44px] w-full items-center justify-center rounded-xl border border-[#14162B]/15 bg-white px-4 text-sm font-extrabold text-[#14162B] hover:bg-[#14162B]/5 disabled:opacity-60 sm:w-auto"
      >
        {saving ? 'Adding challenges...' : 'Add starter challenges'}
      </button>
    </div>
  );
}
