import Link from "next/link";

type ActivityStatus = "In progress" | "Running" | "Completed" | "Needs attention";

type ActivityItem = {
  id: string;
  category: "Lead research" | "Outbound" | "Targeting";
  title: string;
  owner: string;
  status: ActivityStatus;
  summary: string;
  primaryMetric: string;
  secondaryMetric?: string;
  updatedAt: string;
  date: string;
};

const activities: ActivityItem[] = [
  {
    id: "ask-anthropy-lead-research",
    category: "Lead research",
    title: "Ask Anthropy",
    owner: "Elisabeth",
    status: "In progress",
    summary: "Finding small and growing businesses that match the target customer.",
    primaryMetric: "120 leads found",
    secondaryMetric: "93 qualified",
    updatedAt: "11:42 AM",
    date: "Tuesday, October 6",
  },
  {
    id: "ask-anthropy-linkedin-outreach",
    category: "Outbound",
    title: "Ask Anthropy",
    owner: "Christopher",
    status: "Running",
    summary: "Reaching out to qualified HR and recruiting prospects on LinkedIn.",
    primaryMetric: "37 sent",
    secondaryMetric: "4 replies",
    updatedAt: "10:18 AM",
    date: "Tuesday, October 6",
  },
  {
    id: "ask-anthropy-targeting",
    category: "Targeting",
    title: "Ask Anthropy",
    owner: "Melissa",
    status: "Completed",
    summary: "Target customer research and targeting recommendations.",
    primaryMetric: "Completed",
    secondaryMetric: "Delivered Oct 4",
    updatedAt: "4:30 PM",
    date: "Sunday, October 4",
  },
];

const filters = ["All", "Lead research", "Outbound", "Completed"];

function Chevron() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StatusPill({ status }: { status: ActivityStatus }) {
  const styles: Record<ActivityStatus, string> = {
    "In progress": "bg-[#fff7e8] text-[#8a5600]",
    Running: "bg-[#eef4ff] text-[#1f5fbf]",
    Completed: "bg-[#ecf8f1] text-[#087a4b]",
    "Needs attention": "bg-[#fff0f0] text-[#b42318]",
  };

  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${styles[status]}`}>
      {status}
    </span>
  );
}

export default function ActivityPage() {
  const grouped = activities.reduce<Record<string, ActivityItem[]>>((acc, item) => {
    (acc[item.date] ??= []).push(item);
    return acc;
  }, {});

  return (
    <main className="min-h-screen bg-white text-[#111]">
      <div className="min-h-screen">
        {/* Main activity area */}
        <section className="min-w-0 bg-white px-8 py-10 lg:px-12 xl:mr-[32vw] xl:px-14">
          <div className="mx-auto w-full max-w-[900px]">
            <div className="mb-8">
              <h1 className="text-[34px] font-semibold tracking-[-0.03em]">Activity</h1>
              <p className="mt-2 text-[15px] text-[#5f6368]">
                See what Bantico is working on, what&apos;s finished, and what happens next.
              </p>
            </div>

            <div className="mb-8 flex items-center justify-between rounded-[14px] bg-[#eef3ff] px-5 py-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-black text-sm font-semibold text-white">
                  i
                </div>

                <div>
                  <p className="text-sm font-semibold">Your outbound is active</p>
                  <p className="mt-0.5 text-sm text-[#4d5561]">
                    Bantico is currently working on 2 items for you.
                  </p>
                </div>
              </div>

              <Link
                href="/admin/activity/ask-anthropy-lead-research"
                className="rounded-full bg-[#dfe8fb] px-4 py-2 text-sm font-semibold hover:bg-[#d3def5]"
              >
                View current work
              </Link>
            </div>

            <div className="mb-8 flex flex-wrap gap-2">
              {filters.map((filter, i) => (
                <button
                  key={filter}
                  className={
                    i === 0
                      ? "rounded-full bg-black px-4 py-2 text-sm font-semibold text-white"
                      : "rounded-full border border-[#dedede] bg-white px-4 py-2 text-sm font-medium text-[#343434] hover:bg-[#f7f7f7]"
                  }
                >
                  {filter}
                </button>
              ))}
            </div>

            <div className="space-y-9">
              {Object.entries(grouped).map(([date, items]) => (
                <section key={date}>
                  <h2 className="mb-3 text-[15px] font-semibold">{date}</h2>

                  <div className="border-y border-[#e6e6e6]">
                    {items.map((item, index) => (
                      <Link
                        href={`/admin/activity/${item.id}`}
                        key={item.id}
                        className={`group grid grid-cols-[1fr_auto] gap-6 py-6 ${
                          index !== items.length - 1 ? "border-b border-[#ececec]" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="mb-2 flex flex-wrap items-center gap-2.5">
                            <span className="text-xs font-medium uppercase tracking-[0.08em] text-[#6c6c6c]">
                              {item.category}
                            </span>
                            <StatusPill status={item.status} />
                          </div>

                          <h3 className="text-[18px] font-semibold tracking-[-0.01em]">
                            {item.title}
                          </h3>

                          <p className="mt-1 text-sm text-[#6b6b6b]">{item.owner}</p>

                          <p className="mt-4 max-w-2xl text-[15px] leading-6 text-[#333]">
                            {item.summary}
                          </p>

                          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                            <span className="font-semibold">{item.primaryMetric}</span>

                            {item.secondaryMetric && (
                              <span className="text-[#6f6f6f]">{item.secondaryMetric}</span>
                            )}

                            <span className="text-[#9a9a9a]">Updated {item.updatedAt}</span>
                          </div>
                        </div>

                        <div className="flex items-center text-[#b8b8b8] transition group-hover:translate-x-0.5 group-hover:text-black">
                          <Chevron />
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </section>

        {/* Full-width right-side panel */}
        <aside className="border-l border-[#e7e7e7] bg-[#f6f6f6] px-10 py-10 xl:fixed xl:inset-y-0 xl:right-0 xl:w-[32vw] xl:overflow-y-auto">
          <div>
            <h2 className="text-[24px] font-semibold tracking-[-0.025em]">Summary</h2>

            <dl className="mt-7 space-y-5 text-[15px]">
              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Active work</dt>
                <dd className="font-medium text-black">2</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Leads found</dt>
                <dd className="font-medium text-black">120</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Messages sent</dt>
                <dd className="font-medium text-black">37</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Replies</dt>
                <dd className="font-medium text-black">4</dd>
              </div>
            </dl>

            <div className="my-8 h-px bg-[#dddddd]" />

            <p className="text-sm font-semibold">Currently running</p>

            <div className="mt-4">
              <p className="text-[15px] font-semibold text-black">Lead research</p>
              <p className="mt-1 text-sm leading-6 text-[#656565]">Ask Anthropy</p>
              <p className="mt-3 text-sm leading-6 text-[#656565]">
                120 leads found so far. Research and qualification are still in progress.
              </p>
            </div>

            <Link
              href="/admin/activity/ask-anthropy-lead-research"
              className="mt-6 inline-flex rounded-full bg-[#e7e7e7] px-4 py-2.5 text-sm font-semibold hover:bg-[#dddddd]"
            >
              View details
            </Link>

            <div className="my-8 h-px bg-[#dddddd]" />

            <div>
              <p className="text-sm font-semibold">Latest update</p>
              <p className="mt-2 text-sm leading-6 text-[#656565]">
                Elisabeth updated lead research today at 11:42 AM.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
