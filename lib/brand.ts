import type { BakeryInfo } from "./catalogSnapshot";

/**
 * The legal business behind the MakeYourCakes brand: the Food Business Operator
 * on the FSSAI registration certificate (Reg. No. 23624029001006). Named in the
 * terms, privacy policy, contact page and footer.
 */
export const LEGAL_NAME = "Bhuvi Enterprises";

/** Display legacy settings with current branding without rewriting stored records. */
export function publicBakeryBrand(bakery: BakeryInfo): BakeryInfo {
  return {
    ...bakery,
    name: /^make\s*(?:my\s*cake|your\s*cakes)$/i.test(bakery.name.trim())
      ? "MakeYourCakes"
      : bakery.name,
    // Our own domains always show the one inbox customers can reach; orders@ only sends.
    email: /@(?:makemycake|makeyourcakes)\.(?:com|example)$/i.test(bakery.email.trim())
      ? "hello@makeyourcakes.com"
      : bakery.email,
  };
}
