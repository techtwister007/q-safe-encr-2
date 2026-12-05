export const salonLabels = {
  staff: 'Stylist', staff_plural: 'Stylists', item: 'Service', item_plural: 'Services', booking: 'Appointment',
  booking_plural: 'Appointments', order: 'Bill', customer: 'Client', resource: 'Chair',
};

/** Shared taxonomy so services are comparable across salons (future aggregator / benchmarks). */
export const salonTaxonomy = {
  categories: ['hair', 'skin', 'nails', 'makeup', 'bridal', 'spa', 'grooming', 'waxing', 'threading', 'retail'],
  services: [
    'haircut-women', 'haircut-men', 'haircut-kids', 'hair-wash-blowdry', 'hair-colour-global', 'hair-colour-root-touchup', 'highlights',
    'hair-spa', 'keratin', 'smoothening', 'hair-botox', 'beard-trim', 'shave', 'facial', 'cleanup', 'de-tan', 'bleach', 'waxing-full-arms',
    'waxing-full-legs', 'waxing-full-body', 'threading-eyebrows', 'threading-upper-lip', 'manicure', 'pedicure', 'nail-art', 'gel-polish',
    'party-makeup', 'bridal-makeup', 'engagement-makeup', 'saree-draping', 'hairstyling', 'pre-bridal-package', 'head-massage', 'body-massage',
  ],
};

const baseSections = [
  { id: 'hero', type: 'hero', enabled: true, props: { title: '{{business.name}}', subtitle: '{{business.profile.about}}', cta: 'Book now' } },
  { id: 'offers', type: 'offers', enabled: true, props: { title: 'Offers' } },
  { id: 'services', type: 'services', enabled: true, props: { title: 'Services & prices' } },
  { id: 'memberships', type: 'memberships', enabled: true, props: { title: 'Memberships & packages' } },
  { id: 'team', type: 'team', enabled: true, props: { title: 'Our team' } },
  { id: 'gallery', type: 'gallery', enabled: true, props: { title: 'Our work' } },
  { id: 'reviews', type: 'reviews', enabled: true, props: { title: 'What clients say' } },
  { id: 'instagram', type: 'instagram', enabled: true, props: { title: 'Follow us on Instagram' } },
  { id: 'map_hours', type: 'map_hours', enabled: true, props: { title: 'Visit us' } },
  { id: 'faq', type: 'faq', enabled: true, props: { title: 'FAQ' } },
];

/** Default palette of the Blush template (also its registry entry on the server). Muted is tuned to pass AA contrast; text on the soft primary uses the derived deeper shade where it is small. */
export const BLUSH_COLORS = { primary: '#D9777B', accent: '#C2185B', background: '#FDF2F2', surface: '#FFFFFF', text: '#2B2224', muted: '#766C6E' };

export const blushSiteTemplate = {
  key: 'salon-blush', name: 'Blush', vertical: 'salon',
  config: {
    ui_template: 'blush',
    theme: { colors: BLUSH_COLORS, font_heading: 'Poppins', font_body: 'Poppins', radius: '16px', button_style: 'solid', hero_style: 'centered' },
    sections: [
      { id: 'hero', type: 'hero', enabled: true, props: { title: '{{business.name}}', subtitle: '{{business.profile.about}}', cta: 'Book appointment' } },
      { id: 'services', type: 'services', enabled: true, props: { title: 'Our services' } },
      { id: 'offers', type: 'offers', enabled: true, props: { title: 'Special offers' } },
      { id: 'memberships', type: 'memberships', enabled: true, props: { title: 'Memberships and packages' } },
      { id: 'team', type: 'team', enabled: true, props: { title: 'Meet the team' } },
      { id: 'gallery', type: 'gallery', enabled: true, props: { title: 'Our work' } },
      { id: 'reviews', type: 'reviews', enabled: true, props: { title: 'What clients say' } },
      { id: 'map_hours', type: 'map_hours', enabled: true, props: { title: 'Visit us' } },
      { id: 'faq', type: 'faq', enabled: true, props: { title: 'Questions' } },
    ],
  },
};

/** Orchid: lavender page, violet gradient buttons. primary_2 is the lighter end of the gradient. */
export const ORCHID_COLORS = { primary: '#7C4DDB', primary_2: '#A178F5', accent: '#D6409F', background: '#EEEBFB', surface: '#FFFFFF', text: '#1E1B3A', muted: '#625F85' };

export const orchidSiteTemplate = {
  key: 'salon-orchid', name: 'Orchid', vertical: 'salon',
  config: {
    ui_template: 'orchid',
    theme: { colors: ORCHID_COLORS, font_heading: 'Plus Jakarta Sans', font_body: 'Plus Jakarta Sans', radius: '22px', button_style: 'solid', hero_style: 'centered' },
    sections: blushSiteTemplate.config.sections,
  },
};

export const salonSiteTemplates = [
  {
    key: 'salon-luxe', name: 'Salon – Luxe', vertical: 'salon',
    config: {
      theme: { colors: { primary: '#1f1a17', accent: '#c8a26b', background: '#faf7f2', text: '#1f1a17', muted: '#7a6f66' }, font_heading: 'Georgia, serif', font_body: 'system-ui, sans-serif', radius: '4px', button_style: 'solid', hero_style: 'centered' },
      sections: baseSections,
    },
  },
  {
    key: 'salon-bold', name: 'Salon – Bold', vertical: 'salon',
    config: {
      theme: { colors: { primary: '#e2185b', accent: '#111111', background: '#ffffff', text: '#111111', muted: '#666666' }, font_heading: 'Impact, system-ui, sans-serif', font_body: 'system-ui, sans-serif', radius: '16px', button_style: 'pill', hero_style: 'left' },
      sections: [baseSections[0], baseSections[2], baseSections[1], baseSections[5], baseSections[4], baseSections[6], baseSections[3], baseSections[7], baseSections[8], baseSections[9]],
    },
  },
  blushSiteTemplate,
  orchidSiteTemplate,
  {
    key: 'bridal-studio', name: 'Bridal Studio', vertical: 'salon',
    config: {
      theme: { colors: { primary: '#7a1036', accent: '#d4a24c', background: '#fff8f3', text: '#2b1a1f', muted: '#8a6d73' }, font_heading: '"Palatino Linotype", Palatino, serif', font_body: 'system-ui, sans-serif', radius: '8px', button_style: 'solid', hero_style: 'centered' },
      sections: [
        baseSections[0],
        { id: 'bridal', type: 'bridal', enabled: true, props: { title: 'Bridal packages' } },
        baseSections[5], baseSections[2], baseSections[6], baseSections[4], baseSections[8], baseSections[9],
      ],
    },
  },
];

export const salonDefaultTemplate = 'salon-luxe';
