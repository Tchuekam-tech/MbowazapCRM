import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractTemplateFromPrompt,
  normalizeAndPersonalizeTemplate,
  parseDelayTimingFromText,
  parseRawContactList,
  renderCampaignMessage,
} from './campaign-parser';
import { computeRandomDelayMs } from './campaign-engine';
import { createMbowazapTransport } from '@/lib/whatsapp/transport/mbowazap';
import { MbowazapBridgeError } from '@/lib/mbowazap/client';

const EXACT_USER_PASTED_TABLE = `Hôtel Le Best\t+237 673 39 54 93 8\tHôtel Le Bourgeois\t+237 672 74 87 88 9\tHôtel Miwo\t+237 671 851 207 10\tHôtel Quai d'Orsay\t+237 670 751 838 11\tHôtel RAM\t+237 658 39 11 10 12\tGrand Mvan Hôtel\t+237 674 16 76 39 13\tHôtel Nsam Yogam\t+237 651 98 64 54 14\tHôtel Complexe Décor\t+237 658 66 59 14 15\tIsis Hotel\t+237 222 301 303 16\tJeanny Hotel\t+237 698 82 00 67 17\tLiza Hotel\t+237 222 307 462 18\tLa Rochelle Hôtel\t+237 652 21 11 11 19\tSafyad Hotel\t+237 222 30 04 15 20\tMerina Hotel\t+237 221 44 535 21\tSmart Camer\t+237 674 32 55 54 22\tAmerican Electronics\t+237 675 66 75 00 23\tLeader Électronique\t+237 656 979 578 24\tARNO\t+237 697 75 46 11 25\tCORINA SHOPPING\t+237 699 05 95 20 26\tORCA\t+237 222 22 87 82 27\tVision Confort\tNot publicly verified 28\tMaison du Matelas\t+237 675 48 03 23 29\tLa Meublerie\t+237 222 30 42 25 30\tKids Swag\t+237 697 78 11 48 31\tLele Shoes\t+237 675 12 15 98 32\tMbo Kloset\t+237 695 52 83 72 33\tMatt Fashion\t+237 699 93 74 95 34\tWindeck Fashion\t+237 699 12 35 89 35\tFayelle Cosmetics\t+237 699 20 77 01 36\tMoniza Beauty Shop\t+237 657 69 54 06 37\tBeauty Spa by MP\t+237 673 27 79 30 38\tSpectra Beauté Yaoundé\t+237 695 69 54 75 39\tInstitut de Beauté GLADSTONE\t+237 620 11 11 11 40\tKev Beauty\t+237 658 29 27 88 41\tLa Parhelie – MJ Beauty\t+237 697 96 58 68 42\tFashion Diva\t+237 690 665 385 43\tGolden Indian Hair\t+237 656 52 60 84 44\tRestaurant Sawa\t+237 696 84 20 70 45\tRestaurant La Perfection\t+237 695 06 16 26 46\tRestaurant SEYO KAOTAL\t+237 656 94 82 87 47\tC Pizza\t+237 699 74 25 28 48\tDuchess VIP Lounge\t+237 661 10 88 70 49\tNganda Fumée\t+237 696 75 71 33 50\tBiftec 5 Étoiles\tNot publicly verified 51\tComplexe Hôtelier Saint Elie\t+237 694 84 12 99 52\tNoutali Travel Agency\t+237 691 48 01 29 53\tAmigo Travel Logistics\t+237 674 51 87 29 54\tAgence Française de Voyages\t+237 677 93 78 22 55\tMiles Travel Yaoundé\t+237 681 34 36 37 56\tTravel Share\t+237 658 58 95 72 57\tACMA Travel & Consulting\t+237 674 56 19 19 58\tMay B Services\t+237 695 60 81 68 59\tMBC SARL\t+237 675 03 18 11 60\tPolycom SARL\tNot publicly verified 61\tYaoundé Immobilier\t+237 672 98 24 84 62\tLM Platinum Estates\t+237 692 85 05 84 63\tSCI-SK\t+237 678 65 39 68 64\tAGIICAM\t+237 699 39 27 59 65\tImmo La Croisée\t+237 651 48 77 29 66\tMapiole Immobilier\t+237 620 24 00 98 67\tImmoaff\t+237 222 30 58 36 68\tFiducia Immobilière du Cameroun\t+237 222 30 59 94 69\tDeska Investments\t+237 671 73 44 39 70\tSociété BUNS\t+237 222 31 52 75 71\tBATI CONFORT SARL\t+237 696 02 58 80 72\tDJEMO BTP SARL\t+237 696 93 88 89 73\tMETROBOND Construction\t+237 677 63 98 22 74\tPhoenix Construction\t+237 690 25 03 59 75\tGenius Construction\t+237 674 01 19 83 76\tQualibat\t+237 677 78 11 92 77\tARCHI'DIA SARL\t+237 677 76 28 66 78\tBerco Solar\t+237 674 23 96 82 79\tMarco Solaire\t+237 670 00 92 55 80\tMaison Solaire SARL\t+237 672 64 60 60 81\tNyandom Solar Energy\t+237 671 28 89 04 82\tSolar Engineering Technology\t+237 677 62 33 05 83\tCAMLAIT\t+237 222 30 44 50 84\tCongelCam\tNot publicly verified 85\tMaison des Eaux Naturelles\t+237 678 59 29 04 86\tLa Maison de l'Eau\t+237 675 84 89 35 87\tEts Agribusiness\t+237 657 12 45 89 88\tTesagribusines\t+237 678 432 967 89\tSanta Lucia\t+237 665 26 30 74 90\tCarrefour Playce Yaoundé\t+237 699 98 98 79 91\tDovv Marché Central\t+237 690 12 96 42 92\tCarrefour Market Ékié\t+237 695 60 62 27 93\tCabinet Dentaire Dentstar\t+237 222 20 77 99 94\tCabinet Dentaire d'Elig Edzoa\t+237 699 57 76 38 95\tClinique Infiuss\t+237 653 03 85 20 96\tClinique Pépin Legrand\t+237 665 06 91 25 97\tMedicy Medical Diagnostic Center\t+237 699 222 228 98\tSaint Laurent Neurology Center\t+237 699 106 290 99\tGroupe Scolaire Sainte Hélène\t+237 222 23 53 56 100\tCollège EEKO High School\t+237 659 36 56 18`;

const EXACT_USER_PROMPT = `I want to send a personalised message to all this contacts at random timing no more than 20secs you will adapte this base template. Bonjour a vous, Je me permets de vous contacter afin de me présenter et de vous faire découvrir quelques solutions technologiques et créatives que nous développons au sein de GianTecH Empire.  Je suis Tchuekam Loïc Rostand, Fondateur de GianTecH Empire, une entreprise technologique spécialisée dans le développement de solutions numériques, l'intelligence artificielle et l'automatisation des activités professionnelles. Nous développons actuellement deux offres qui pourraient être particulièrement intéressantes pour votre entreprise :  1. MboaWazzap : Une application conçue pour aider les entreprises à mieux gérer leurs activités sur WhatsApp, organiser leurs clients, suivre les prospects et ne manquer aucune opportunité de vente.  2. Vidéos publicitaires professionnelles : Nous réalisons des publicités modernes et haut de gamme pour mettre vos produits et services en valeur, attirer l'attention et donner envie aux clients d'acheter. Des vidéos adaptées à vos campagnes sur les réseaux sociaux.  Notre objectif est de vous aider à gagner en visibilité, attirer davantage de clients et développer votre chiffre d'affaires.  J'aimerais vous présenter ces deux offres à travers une courte démonstration.`;

describe('Jarvis Campaign Contact List & Template Parser', () => {
  it('parses the exact 94-row collapsed table paste with zero row-index phone corruption', () => {
    const parsed = parseRawContactList(EXACT_USER_PASTED_TABLE, {
      defaultCountryCode: '237',
    });

    expect(parsed.totalCandidateRows).toBe(94);
    expect(parsed.contacts).toHaveLength(90);
    expect(parsed.skippedInvalid).toHaveLength(4);

    // First, middle, 8-digit landline, and 100th contacts have exact clean digits (no trailing 8, 9, 100)
    expect(parsed.contacts[0]).toMatchObject({
      name: 'Hôtel Le Best',
      phone: '237673395493',
    });
    expect(parsed.contacts[1]).toMatchObject({
      name: 'Hôtel Le Bourgeois',
      phone: '237672748788',
    });
    expect(parsed.contacts.find((c) => c.name === 'Merina Hotel')?.phone).toBe('23722144535');
    expect(parsed.contacts.find((c) => c.name === 'Groupe Scolaire Sainte Hélène')?.phone).toBe(
      '237222235356'
    );
    expect(parsed.contacts[parsed.contacts.length - 1]).toMatchObject({
      name: 'Collège EEKO High School',
      phone: '237659365618',
    });

    // All 4 "Not publicly verified" businesses are accurately captured in skippedInvalid
    expect(parsed.skippedInvalid.map((s) => s.name)).toEqual([
      'Vision Confort',
      'Biftec 5 Étoiles',
      'Polycom SARL',
      'CongelCam',
    ]);
  });

  it('parses multi-line CSV, TSV with headers, and local national numbers when defaultCountryCode is set', () => {
    const csv = [
      'Name,Phone',
      'Alice Ndongo, +237 670 10 19 70',
      '2. Maison Belle - 699 11 22 33',
      'Duplicate Alice, +237670101970',
    ].join('\n');

    const res = parseRawContactList(csv, { defaultCountryCode: '237' });
    expect(res.contacts).toHaveLength(2);
    expect(res.duplicatesCount).toBe(1);
    expect(res.contacts[0]).toMatchObject({ name: 'Alice Ndongo', phone: '237670101970' });
    expect(res.contacts[1]).toMatchObject({ name: 'Maison Belle', phone: '237699112233' });
  });

  it('extracts <=20s random timing, formats paragraphs, and converts "Bonjour a vous" to "Bonjour {{name}}"', () => {
    const timing = parseDelayTimingFromText(EXACT_USER_PROMPT);
    expect(timing).toEqual({
      minDelaySeconds: 5,
      maxDelaySeconds: 20,
      explicit: true,
    });

    const tpl = extractTemplateFromPrompt(EXACT_USER_PROMPT, { personalizeWithName: true });
    expect(tpl).toBeTruthy();
    expect(tpl).toMatch(/^Bonjour \{\{name\}\},/);
    expect(tpl).toContain('\n\n1. MboaWazzap :');
    expect(tpl).toContain('\n\n2. Vidéos publicitaires professionnelles :');

    const rendered = renderCampaignMessage(tpl!, {
      name: 'Hôtel Le Best',
      phone: '237673395493',
    });
    expect(rendered).toMatch(/^Bonjour Hôtel Le Best,/);
    expect(rendered).not.toContain('Bonjour a vous');
    expect(rendered).not.toContain('{{name}}');

    // Graceful fallback when a contact only has a phone number
    const fallbackRendered = renderCampaignMessage(
      normalizeAndPersonalizeTemplate('Bonjour a vous, voici notre offre.'),
      { name: '+237670000000', phone: '237670000000' }
    );
    expect(fallbackRendered).toBe('Bonjour à vous, voici notre offre.');
  });

  it('reads local numbers, keeping the leading 0 where it is part of the number', () => {
    const phones = (text: string, defaultCountryCode: string) =>
      parseRawContactList(text, { defaultCountryCode }).contacts.map((c) => c.phone);
    expect(phones('Awa, 0708091011', '225')).toEqual(['2250708091011']);
    expect(phones('Brice, 06 612 34 56', '242')).toEqual(['242066123456']);
    expect(phones('Claire, 06 12 34 56 78', '33')).toEqual(['33612345678']);
    expect(phones('Didier, 673 39 54 93', '237')).toEqual(['237673395493']);
  });

  it('inserts a name as it is written', () => {
    expect(renderCampaignMessage('Bonjour {{name}}', { name: 'Cash $$ & $& Co' })).toBe(
      'Bonjour Cash $$ & $& Co'
    );
  });

  it('keeps random campaign delays strictly within [minDelaySeconds, maxDelaySeconds]', () => {
    expect(computeRandomDelayMs(5, 20, () => 0)).toBe(5000);
    expect(computeRandomDelayMs(5, 20, () => 1)).toBe(20000);
    expect(computeRandomDelayMs(5, 20, () => 0.5)).toBe(12500);
  });
});

describe('MboWazap Proactive Campaign Outreach Gate', () => {
  it('allows cold outreach when allowProactiveOutreach=true while preserving reply_only by default', async () => {
    const dbZeroCustomerMsgs = {
      from: () => ({
        select: function () {
          return this;
        },
        eq: function () {
          return this;
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ count: 0, error: null }),
      }),
    } as unknown as SupabaseClient;

    const sendSpy = vi.fn(async () => ({ messageId: '3EB0CAMP1', timestamp: 1700000000 }));
    const unused = () => Promise.reject(new Error('unused'));
    const client = {
      ping: unused,
      metrics: unused,
      pair: unused,
      getPairing: unused,
      cancelPairing: unused,
      getSession: unused,
      logout: unused,
      setBrain: unused,
      setContactAi: unused,
      presence: unused,
      react: unused,
      send: sendSpy,
    };

    const defaultTransport = createMbowazapTransport({
      session: '237600000001',
      db: dbZeroCustomerMsgs,
      client,
    });
    await expect(
      defaultTransport.sendText({
        to: '237673395493',
        conversationId: 'conv-cold',
        origin: 'automation',
        text: 'Bonjour Hôtel Le Best',
      })
    ).rejects.toMatchObject({ code: 'reply_only', status: 409 });

    const campaignTransport = createMbowazapTransport({
      session: '237600000001',
      db: dbZeroCustomerMsgs,
      client,
      allowProactiveOutreach: true,
    });
    await expect(
      campaignTransport.sendText({
        to: '237673395493',
        conversationId: 'conv-cold',
        origin: 'automation',
        text: 'Bonjour Hôtel Le Best',
      })
    ).resolves.toEqual({ messageId: '3EB0CAMP1' });
    expect(sendSpy).toHaveBeenCalledTimes(1);

    // Non-WhatsApp landline error surfaces cleanly as 422
    const rejectLandlineClient = {
      ...client,
      send: vi.fn(async () => {
        throw new MbowazapBridgeError(
          'recipient_not_on_whatsapp',
          '237222301303 is not registered on WhatsApp',
          422
        );
      }),
    };
    const landlineTransport = createMbowazapTransport({
      session: '237600000001',
      db: dbZeroCustomerMsgs,
      client: rejectLandlineClient,
      allowProactiveOutreach: true,
    });
    await expect(
      landlineTransport.sendText({
        to: '237222301303',
        conversationId: 'conv-landline',
        origin: 'automation',
        text: 'Bonjour Isis Hotel',
      })
    ).rejects.toMatchObject({
      code: 'mbowazap_recipient_not_on_whatsapp',
      status: 422,
    });
  });
});
