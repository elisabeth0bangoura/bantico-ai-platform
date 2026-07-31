"use client";

type StepRoleProps = {
  selectedTeam: string;
  setSelectedTeam: (value: string) => void;
  err: string | null;
  busy: boolean;
  onBack: () => void;
  onContinue: () => void;
  clearError: () => void;
};

const TEAM_OPTIONS = ["RevOps", "Agency", "Marketing", "Sales", "Other"];

function ArrowLeftIcon() {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className="h-3 w-3"
      aria-hidden="true"
    >
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

export default function StepRole({
  selectedTeam,
  setSelectedTeam,
  err,
  busy,
  onBack,
  onContinue,
  clearError,
}: StepRoleProps) {
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-4 pb-8 pt-[128px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="relative inline-flex h-7 items-center justify-center rounded border border-transparent px-2 text-[#111827] transition hover:bg-black/[0.05]"
              aria-label="Go back"
            >
              <ArrowLeftIcon />
            </button>

           <h1 className="font-serif text-3xl font-normal leading-[0.95] tracking-[-0.055em] text-[#111111]">

              What team are you on?
            </h1>
          </div>

          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            This helps us personalize your Bantico experience and show you
            relevant templates.
          </p>
        </div>
      </div>

      <form
        className="flex flex-col gap-12"
        onSubmit={(e) => {
          e.preventDefault();

          if (!busy && selectedTeam) {
            onContinue();
          }
        }}
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-x-2 gap-y-3">
            {TEAM_OPTIONS.map((team) => {
              const isSelected = selectedTeam === team;

              return (
                <button
                  key={team}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setSelectedTeam(team);
                    clearError();
                  }}
                  className={`flex h-9 cursor-pointer items-center gap-2 rounded-sm border px-3 text-sm transition-colors select-none focus-visible:outline-2 focus-visible:outline-[#2563eb] ${
                    isSelected
                      ? "border-[#2563eb] bg-[#eff6ff] text-[#111827] hover:border-[#2563eb] hover:bg-[#eff6ff]"
                      : "border-[#dfe3ea] bg-white text-[#111827] hover:border-[#c4cad4] hover:bg-[#f7f8fa]"
                  }`}
                >
                  {team}
                </button>
              );
            })}
          </div>

          {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}
        </div>

        <button
          type="submit"
          disabled={busy || !selectedTeam}
          className="inline-flex h-9 w-fit items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving..." : "Continue"}
        </button>
      </form>
    </div>
  );
}