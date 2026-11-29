/** Single source of truth for naming. No third-party automotive brands anywhere in the product. */
export const BRAND = {
  /** The app's name, as shown in the header, titles and footer. */
  app: 'QUANTARA',
  /** @deprecated The app is called QUANTARA; kept as an alias so older references render the same name. */
  team: 'QUANTARA',
  short: 'QUANTARA',
  product: 'QUANTARA AGI Twin',
  /** What AGI stands for here. */
  agi: 'Artificial Generalised Intelligence for cars',
  tagline: 'The AGI digital twin for connected cars.',
  vehicle: 'Q1 Compact EV SUV',
  vehicleNote: 'Illustrative vehicle and simulated telemetry. Not manufacturer data.',
} as const;
