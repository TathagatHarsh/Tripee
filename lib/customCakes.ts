import { normalizePhone, siteUrl } from "./whatsapp";

/**
 * The bakery's own custom work, shown at /custom-cakes and on the home page.
 *
 * Files live in public/custom/: photos are studio shots as 900x1200 WebP, videos
 * as silent H.264 with a WebP poster. Both drop EXIF, location included. Custom cakes are quoted, not sold from
 * the catalogue, so every call to action is a WhatsApp chat with the bakery.
 */
export type CustomGroup = "kids" | "weddings" | "celebrations";

export interface CustomCake {
  id: string;
  group: CustomGroup;
  alt: string;
  width?: number;
  height?: number;
  /** Photos are `/custom/<id>-grey.webp`; videos are `/custom/<id>.mp4` with a `.poster.webp`. */
  video?: true;
  /** A photo the admin uploaded (lib/customCakeData): its Blob URL, used instead of /custom/<id>. */
  src?: string;
}

export const CUSTOM_GROUPS: { id: CustomGroup; title: string; blurb: string }[] = [
  { id: "kids", title: "Kids' birthdays", blurb: "Jungles, princesses, space and superheroes, with their name on top." },
  { id: "weddings", title: "Weddings & engagements", blurb: "Tiered, floral and as grand or as quiet as the day." },
  { id: "celebrations", title: "Every other celebration", blurb: "Anniversaries, milestones, big birthdays and just because." },
];

const P = 900, T = 1200, V = { width: P, height: T, video: true } as const;

export const CUSTOM_CAKES: CustomCake[] = [
  { id: "ballerina-pink-butterflies-angle", group: "kids", width: P, height: T, alt: "Pink and white ballerina cake with butterflies, piped ribbons and gold Better Together and Happy Birthday toppers" },
  { id: "jungle-three-tier", group: "kids", width: P, height: T, alt: "Two-tier jungle cake for a fourth birthday with a lion, a giraffe, a squirrel and an elephant" },
  { id: "space-astronaut-moon", group: "kids", width: P, height: T, alt: "Two-tier blue space cake with an astronaut on a crescent moon" },
  { id: "under-the-sea", group: "kids", ...V, alt: "Three-tier under-the-sea cake with a whale, an octopus and seahorses" },
  { id: "unicorn-rainbow", group: "kids", width: P, height: T, alt: "Pink unicorn and rainbow cake for a second birthday" },
  { id: "doll-red-frock", group: "kids", width: P, height: T, alt: "Fondant doll in a red frock on a white and pink ombré cake with sugar flowers" },
  { id: "jungle-tree-two-tier", group: "kids", width: P, height: T, alt: "Two-tier jungle birthday cake with a lion on top, a tree, monkeys, a giraffe and an elephant" },
  { id: "teddy-cloud-two-tier", group: "kids", width: P, height: T, alt: "Two-tier brown and cream teddy bear cake with clouds, gold stars, bunting and balloons" },
  { id: "construction-digger", group: "kids", width: P, height: T, alt: "Construction-site birthday cake with a digger, cones and a little builder" },
  { id: "lilac-princess", group: "kids", width: P, height: T, alt: "Lilac princess cake with a fondant princess topper" },
  { id: "jungle-lion-bunting", group: "kids", width: P, height: T, alt: "Two-tier jungle cake with a lion, a monkey, a giraffe and bunting" },
  { id: "moon-stars-dancer", group: "kids", width: P, height: T, alt: "Grey and blue cake with a gold crescent moon, stars and a little fondant dancer" },
  { id: "teddy-lilac-two-tier", group: "kids", width: P, height: T, alt: "Two-tier lilac and white teddy bear cake with balloons and bunting" },
  { id: "playing-cards-first-birthday", group: "kids", width: P, height: T, alt: "Red and black playing-card cake with a gold crown for a first birthday" },
  { id: "butterfly-fairy", group: "kids", width: P, height: T, alt: "Two-tier white and pink butterfly cake with a fondant fairy" },
  { id: "jungle-white-gifts", group: "kids", width: P, height: T, alt: "White jungle birthday cake with a lion, a monkey, a zebra and a giraffe" },
  { id: "girl-pink-balloons", group: "kids", width: P, height: T, alt: "White cake with a fondant girl in a pink dress and pink balloons" },
  { id: "doll-red-dress-daisies", group: "kids", width: P, height: T, alt: "White and pink cake with a fondant girl in a red dress and sugar daisies" },
  { id: "jungle-sheet-first-birthday", group: "kids", width: P, height: T, alt: "Teal sheet cake with jungle animal toppers for a first birthday" },
  { id: "butterflies-one-three-tier", group: "kids", width: P, height: T, alt: "Three-tier white first-birthday cake with pink butterflies, purple brushstrokes, pearl balls and gold One and Happy Birthday toppers" },
  { id: "teddy-hot-air-balloons", group: "kids", width: P, height: T, alt: "Three-tier sky-blue first-birthday cake with teddy bears, clouds and striped hot-air balloons" },
  { id: "jungle-green-leaves", group: "kids", width: P, height: T, alt: "Jungle birthday cake with a lion, a giraffe, a zebra, an elephant and a leopard among green leaves" },
  { id: "doll-angel-wings", group: "kids", width: P, height: T, alt: "Three-tier pink and white cake with a doll topper, white feather wings, butterflies, a pink bow and lilies" },

  { id: "engaged-three-tier-rings", group: "weddings", width: P, height: T, alt: "Three-tier white and sage Just Engaged cake with roses and a ring topper" },
  { id: "happy-married-lilac", group: "weddings", ...V, alt: "Three-tier lilac Happy Married cake with lilies and orchids" },
  { id: "engaged-sage-lilies", group: "weddings", width: P, height: T, alt: "Sage green Just Engaged cake with white lilies and roses" },
  { id: "white-pink-lilies", group: "weddings", width: P, height: T, alt: "Two-tier white engagement cake with pink and white lilies and a gold ring topper" },
  { id: "engaged-ombre-roses", group: "weddings", width: P, height: T, alt: "Three-tier ombré engagement cake with white roses and baby's breath" },
  { id: "white-flower-garland", group: "weddings", width: P, height: T, alt: "Two-tier white engagement cake with garlands of purple flowers and a gold Engaged topper" },

  { id: "sage-gold-drip", group: "celebrations", width: P, height: T, alt: "Two-tier sage and white cake with a gold drip and fresh roses" },
  { id: "swan-three-tier", group: "celebrations", ...V, alt: "Three-tier white birthday cake with sugar swans and pearl balls" },
  { id: "purple-drape-lily", group: "celebrations", width: P, height: T, alt: "Two-tier purple cake with a fondant drape, pearls and a white lily" },
  { id: "fresh-roses-sunflowers", group: "celebrations", width: P, height: T, alt: "Two-tier white engagement cake with peach and red roses on a gold ring stand" },
  { id: "birthday-king", group: "celebrations", width: P, height: T, alt: "Blue and white Birthday King cake with gold accents" },
  { id: "doctor-coat", group: "celebrations", width: P, height: T, alt: "White doctor's-coat cake with a pink collar and a fondant stethoscope" },
  { id: "pink-heart", group: "celebrations", width: P, height: T, alt: "Heart-shaped pink and white cake with fondant hearts and a pearl border" },
  { id: "pink-bows", group: "celebrations", width: P, height: T, alt: "Pink and cream cake tied with ribbon bows and a piped birthday message" },
  { id: "handwritten-sheet", group: "celebrations", width: P, height: T, alt: "White cream sheet cake with a handwritten chocolate birthday message" },
  { id: "large-sheet-piped", group: "celebrations", width: P, height: T, alt: "Large cream sheet cake with a piped birthday message and a biscuit border" },
  { id: "crown-pink-bow", group: "celebrations", width: P, height: T, alt: "Two-tier white cake with sugar pearls, a pink tulle bow and a gold crown topper" },
];

/** The six the home page shows. */
export const HOME_CUSTOM_IDS = ["jungle-three-tier", "engaged-three-tier-rings", "space-astronaut-moon", "sage-gold-drip", "unicorn-rainbow", "teddy-lilac-two-tier"];

// "-grey": the 2026-12 grey-background studio shots get a new URL so cached older photos are not served.
export const customSrc = (c: CustomCake) => c.src ?? `/custom/${c.id}${c.video ? ".mp4" : "-grey.webp"}`;
export const customPoster = (c: CustomCake) => `/custom/${c.id}.poster.webp`;

/** The link an enquiry carries: the cake's photo (or video) itself, so the bakery sees exactly which one was meant. */
export const customCakeLink = (c: CustomCake) => c.src ?? `${siteUrl()}${customSrc(c)}`;

/** The bakery's number as WhatsApp wants it, or null if the saved number is not a phone. */
export const whatsappTo = (phone: string) => normalizePhone(phone);

/** A wa.me chat with the bakery's number from /admin/settings, or null if that number is not a phone. */
export function whatsappHref(phone: string, text: string): string | null {
  const to = normalizePhone(phone);
  return to ? `https://wa.me/${to}?text=${encodeURIComponent(text)}` : null;
}
