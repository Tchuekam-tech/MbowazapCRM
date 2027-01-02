import { getTranslations } from 'next-intl/server';

import { FAQ_IDS, getSiteUrl, PLANS } from './config';

/** Organisation, product and FAQ data for search engines (schema.org). */
export async function StructuredData() {
  const meta = await getTranslations('Landing.meta');
  const pricing = await getTranslations('Landing.pricing');
  const faq = await getTranslations('Landing.faq');
  const siteUrl = getSiteUrl();

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: 'MboWazap',
        url: `${siteUrl}/`,
        logo: `${siteUrl}/icon`,
      },
      {
        '@type': 'SoftwareApplication',
        name: 'MboWazap',
        url: `${siteUrl}/`,
        description: meta('description'),
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        publisher: { '@id': `${siteUrl}/#organization` },
        offers: PLANS.map((plan) => ({
          '@type': 'Offer',
          name: pricing(`${plan.id}Name`),
          price: plan.priceXaf,
          priceCurrency: 'XAF',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: plan.priceXaf,
            priceCurrency: 'XAF',
            billingDuration: 'P1M',
          },
        })),
      },
      {
        '@type': 'FAQPage',
        mainEntity: FAQ_IDS.map((id) => ({
          '@type': 'Question',
          name: faq(`${id}Q`),
          acceptedAnswer: { '@type': 'Answer', text: faq(`${id}A`) },
        })),
      },
    ],
  };

  return (
    <script
      type="application/ld+json"
      // Escape "<" so no string can close the script element early.
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(graph).replace(/</g, '\\u003c'),
      }}
    />
  );
}
