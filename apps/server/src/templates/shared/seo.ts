import * as core from '@vs/core';

const SCHEMA_DAYS: Record<string, string> = { mon: 'Mo', tue: 'Tu', wed: 'We', thu: 'Th', fri: 'Fr', sat: 'Sa', sun: 'Su' };

/** schema.org JSON-LD for the salon (kept in the server-rendered HTML for search engines). */
export function jsonLd(d: any, url: string) {
  const b = d.business, p = b.profile ?? {};
  const ld: any = { '@context': 'https://schema.org', '@type': core.VERTICALS[b.vertical]?.schemaType ?? 'LocalBusiness', name: b.name, url, telephone: p.phone, image: p.cover_url ?? p.logo_url,
    address: p.address ? { '@type': 'PostalAddress', streetAddress: p.address, addressLocality: p.city, addressCountry: 'IN' } : undefined,
    geo: p.lat && p.lng ? { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng } : undefined, sameAs: [p.instagram_url].filter(Boolean),
    priceRange: '₹₹', hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Services', itemListElement: d.menu.flatMap((c: any) => c.items.slice(0, 30).map((i: any) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: i.name }, price: ((i.variants?.[0]?.price_paise ?? i.price_paise) / 100).toFixed(0), priceCurrency: 'INR' }))) } };
  if (d.reputation) ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: d.reputation.rating, reviewCount: d.reputation.review_count };
  if (p.hours) ld.openingHours = Object.entries(p.hours).filter(([, v]: any) => v && v !== 'closed').map(([k, v]: any) => `${SCHEMA_DAYS[k]} ${v.open ?? '10:00'}-${v.close ?? '21:00'}`);
  return `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`;
}
