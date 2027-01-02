'use client';

import { Tabs } from '@base-ui/react/tabs';

/**
 * Product areas as tabs. Panels stay mounted so their text is in the server
 * HTML; images in hidden panels are only fetched once shown.
 */
export function ShowcaseTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { id: string; label: string; content: React.ReactNode }[];
}) {
  return (
    <Tabs.Root defaultValue={tabs[0]?.id} className="mt-12">
      <Tabs.List
        activateOnFocus
        aria-label={label}
        className="no-scrollbar flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-white/[0.08] p-1"
      >
        {tabs.map((tab) => (
          <Tabs.Tab
            key={tab.id}
            value={tab.id}
            className="h-10 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium whitespace-nowrap text-white/70 transition-colors hover:text-white focus-visible:-outline-offset-2 data-active:bg-white data-active:text-(--lp-ink)"
          >
            {tab.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {tabs.map((tab) => (
        <Tabs.Panel key={tab.id} value={tab.id} keepMounted className="mt-10">
          {tab.content}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}
