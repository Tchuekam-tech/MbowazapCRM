// Screens captured from the CRM itself, filled with fictional sample data.
// French visitors see the French interface; other locales see English.

// Types the image imports below. `next-env.d.ts` does too, but it is generated
// and gitignored, so a fresh checkout (CI runs `typecheck` before `build`)
// would not have it.
/// <reference types="next/image-types/global" />
import type { StaticImageData } from 'next/image';

import enAssistant from './screens/en/assistant.webp';
import enAssistantPhone from './screens/en/assistant-phone.webp';
import enAutomations from './screens/en/automations.webp';
import enAutomationsPhone from './screens/en/automations-phone.webp';
import enCampaigns from './screens/en/campaigns.webp';
import enCampaignsPhone from './screens/en/campaigns-phone.webp';
import enContacts from './screens/en/contacts.webp';
import enContactsPhone from './screens/en/contacts-phone.webp';
import enDetailAnswer from './screens/en/detail-answer.webp';
import enDetailFollow from './screens/en/detail-follow.webp';
import enDetailOrganise from './screens/en/detail-organise.webp';
import enInbox from './screens/en/inbox.webp';
import enInboxPhone from './screens/en/inbox-phone.webp';
import enJarvis from './screens/en/jarvis.webp';
import enJarvisPhone from './screens/en/jarvis-phone.webp';
import enPipelines from './screens/en/pipelines.webp';
import enPipelinesPhone from './screens/en/pipelines-phone.webp';
import frAssistant from './screens/fr/assistant.webp';
import frAssistantPhone from './screens/fr/assistant-phone.webp';
import frAutomations from './screens/fr/automations.webp';
import frAutomationsPhone from './screens/fr/automations-phone.webp';
import frCampaigns from './screens/fr/campaigns.webp';
import frCampaignsPhone from './screens/fr/campaigns-phone.webp';
import frContacts from './screens/fr/contacts.webp';
import frContactsPhone from './screens/fr/contacts-phone.webp';
import frDetailAnswer from './screens/fr/detail-answer.webp';
import frDetailFollow from './screens/fr/detail-follow.webp';
import frDetailOrganise from './screens/fr/detail-organise.webp';
import frInbox from './screens/fr/inbox.webp';
import frInboxPhone from './screens/fr/inbox-phone.webp';
import frJarvis from './screens/fr/jarvis.webp';
import frJarvisPhone from './screens/fr/jarvis-phone.webp';
import frPipelines from './screens/fr/pipelines.webp';
import frPipelinesPhone from './screens/fr/pipelines-phone.webp';

type Responsive = { desktop: StaticImageData; phone: StaticImageData };

export const SCREEN_IDS = [
  'inbox',
  'contacts',
  'pipeline',
  'assistant',
  'automation',
  'campaigns',
  'jarvis',
] as const;

export type ScreenId = (typeof SCREEN_IDS)[number];

type ScreenSet = {
  screens: Record<ScreenId, Responsive>;
  details: Record<'answer' | 'organise' | 'follow', StaticImageData>;
};

const EN: ScreenSet = {
  screens: {
    inbox: { desktop: enInbox, phone: enInboxPhone },
    contacts: { desktop: enContacts, phone: enContactsPhone },
    pipeline: { desktop: enPipelines, phone: enPipelinesPhone },
    assistant: { desktop: enAssistant, phone: enAssistantPhone },
    automation: { desktop: enAutomations, phone: enAutomationsPhone },
    campaigns: { desktop: enCampaigns, phone: enCampaignsPhone },
    jarvis: { desktop: enJarvis, phone: enJarvisPhone },
  },
  details: {
    answer: enDetailAnswer,
    organise: enDetailOrganise,
    follow: enDetailFollow,
  },
};

const FR: ScreenSet = {
  screens: {
    inbox: { desktop: frInbox, phone: frInboxPhone },
    contacts: { desktop: frContacts, phone: frContactsPhone },
    pipeline: { desktop: frPipelines, phone: frPipelinesPhone },
    assistant: { desktop: frAssistant, phone: frAssistantPhone },
    automation: { desktop: frAutomations, phone: frAutomationsPhone },
    campaigns: { desktop: frCampaigns, phone: frCampaignsPhone },
    jarvis: { desktop: frJarvis, phone: frJarvisPhone },
  },
  details: {
    answer: frDetailAnswer,
    organise: frDetailOrganise,
    follow: frDetailFollow,
  },
};

export function screensFor(locale: string): ScreenSet {
  return locale === 'fr' ? FR : EN;
}
