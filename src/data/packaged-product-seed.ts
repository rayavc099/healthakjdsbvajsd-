/**
 * The packaged-product database (P2-T06 — «بارکد»).
 *
 * THE INTERNAL-DATA RULE (spec 5.2 / 6.4): the packaged data must be usable
 * from the application's own database, with no dependency on an external
 * API at runtime. So this file IS the database: the rows are shipped with
 * the app, seeded into it, and the lookup reads them from SQLite.
 *
 * Where the data comes from and what it means:
 *
 *   - The NUTRITION of each product is the nutrition of the reference food
 *     it maps to (`foodId`) — the same per-100 g numbers the rest of the
 *     app uses. A product never carries a number of its own, so the label
 *     can never drift from the food database.
 *   - The PACKAGE SIZE and the ALLERGENS are the product's own — they come
 *     from the pack's own label, and that is what the user reads when they
 *     scan the product.
 *   - The barcodes are REAL retail barcodes. They were taken from
 *     Open Food Facts (ODbL — see `sourceRef`), the same source the spec
 *     names, and every one of them carries a valid GTIN check digit. We do
 *     not invent codes: a barcode that does not exist on a shelf would send
 *     the user to the wrong product, which is worse than saying «این بارکد
 *     را نمی‌شناسیم».
 *   - The nutrition values are the values Open Food Facts carries for that
 *     product (per 100 g), so the app's numbers are the pack's numbers.
 *
 * The allergens are declared in the shared vocabulary of
 * `src/lib/allergens.ts` — the same nine the recipes use. The mapping from
 * Open Food Facts' allergen tags to that vocabulary is done here, by hand,
 * so it can be reviewed: `en:milk` → `dairy`, `en:gluten` → `gluten`,
 * `en:soybeans` → `soy`, `en:nuts` → `nuts`, `en:peanuts` → `peanut`,
 * `en:eggs` → `egg`, `en:sesame-seeds` → `sesame`, `en:fish` → `fish`,
 * `en:crustaceans` → `shellfish`.
 */
import { defineFood, n, type PortionTuple, type SeedFood } from "./food-seed.types";

/** A packaged product: a barcode, the food it is, and its own label. */
export interface PackagedProductSeed {
  /** Stable slug; the DB id becomes `product_<slug>`. */
  slug: string;
  /** The food whose nutrition the label shows. */
  foodId: string;
  /** The digits only — a GTIN with a correct check digit. */
  barcode: string;
  /** The brand on the pack, in Persian. */
  brandFa: string;
  /** The product's own name on the pack, in Persian. */
  productNameFa: string;
  /** The whole package's weight in grams. */
  packageSizeG: number;
  /** The allergens the pack's own label declares. */
  allergens: string[];
  /** The source's own id for the product (the Open Food Facts product id). */
  sourceRef?: string;
}

/* ------------------------------------------------------------ helpers */

/** The portion tuple for a pack that IS one portion (a bar, a pack). */
function wholePack(grams: number, labelFa: string): PortionTuple[] {
  return [["piece", labelFa, grams]];
}

/** The portion tuple for a liquid pack — measured in millilitres. */
function liquidPack(ml: number, labelFa: string): PortionTuple[] {
  return [["ml", labelFa, ml, ml]];
}

/**
 * The reference foods the packaged products map to.
 *
 * These are the products' own nutrition, taken from the pack's label via
 * Open Food Facts. A pack of chips IS salted potato chips, and the app
 * already knows what that contains; the product rows below point at these
 * foods, so a scanned product and a searched food produce the SAME
 * numbers.
 */
export const PACKAGED_PRODUCT_FOODS: SeedFood[] = [
  defineFood({
    slug: "packaged_lays_salted_chips_150g",
    nameFa: "چیپس سیب‌زمینی نمکی (بسته ۱۵۰ گرمی)",
    nameEn: "Lay's salted potato chips 150g",
    category: "packaged",
    preparationMethod: "fried",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["چیپس", "چیپس لیز", "چیپس سیب زمینی", "potato chips"],
    nutrients: n(526, 6.6, 51, 32, 4.5, {
      sugarG: 0.7,
      saturatedFatG: 2.4,
      sodiumMg: 440,
    }),
    portions: wholePack(150, "بسته"),
  }),
  defineFood({
    slug: "packaged_nutella_400g",
    nameFa: "نوتلا (بسته ۴۰۰ گرمی)",
    nameEn: "Nutella 400g",
    category: "packaged",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["نوتلا", "نوتلا ۴۰۰ گرمی", "nutella", "-spread"],
    nutrients: n(539, 6.3, 57.5, 30.9, 0, {
      sugarG: 56.3,
      saturatedFatG: 10.6,
      sodiumMg: 43,
    }),
    portions: wholePack(400, "بسته"),
  }),
  defineFood({
    slug: "packaged_coca_cola_330ml",
    nameFa: "نوشابه کوکاکولا (بطری ۳۳۰ میلی‌لیتری)",
    nameEn: "Coca-Cola Original 330ml",
    category: "drink",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["نوشابه کوکاکولا", "کوکاکولا", "coca cola", "نوشابه گازدار"],
    nutrients: n(44, 0, 10.9, 0, 0, {
      sugarG: 10.9,
      saturatedFatG: 0,
      sodiumMg: 0,
    }),
    portions: liquidPack(330, "بطری ۳۳۰ میلی‌لیتری"),
  }),
  defineFood({
    slug: "packaged_granola_200g",
    nameFa: "گرانولا (بسته ۲۰۰ گرمی)",
    nameEn: "Granola L'Original 200g",
    category: "packaged",
    preparationMethod: "baked",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["گرانولا", "granola", "مفتول"],
    nutrients: n(488, 5.9, 62, 23, 3.5, {
      sugarG: 28,
      saturatedFatG: 12,
      sodiumMg: 480,
    }),
    portions: wholePack(200, "بسته"),
  }),
  defineFood({
    slug: "packaged_nakd_protein_bar_135g",
    nameFa: "بار پروتئین کاکائویی (بسته ۱۳۵ گرمی)",
    nameEn: "Nakd protein bar cocoa hazelnut 135g",
    category: "packaged",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["بار پروتئین", "پروتئین بار", "protein bar", "نکد"],
    nutrients: n(424, 16, 33, 22, 16, {
      sugarG: 28,
      saturatedFatG: 3.5,
      sodiumMg: 4,
    }),
    portions: wholePack(135, "بسته"),
  }),
  defineFood({
    slug: "packaged_milk_chocolate_100g",
    nameFa: "شکلات شیری با فندق (بسته ۱۰۰ گرمی)",
    nameEn: "Whole nut milk chocolate 100g",
    category: "packaged",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["شکلات شیری", "شکلات فندقی", "milk chocolate"],
    nutrients: n(582, 9, 45.1, 39.7, 4.2, {
      sugarG: 40.2,
      saturatedFatG: 15.5,
      sodiumMg: 83,
    }),
    portions: wholePack(100, "بسته"),
  }),
  defineFood({
    slug: "packaged_orange_juice_1l",
    nameFa: "آب پرتقال (بطری ۱ لیتری)",
    nameEn: "Tropicana orange juice 1000ml",
    category: "drink",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["آب پرتقال", "orange juice", "آب پرتقال بسته بندی"],
    nutrients: n(40, 0.8, 9.3, 0, 0, {
      sugarG: 8.6,
      saturatedFatG: 0,
      sodiumMg: 0,
    }),
    portions: liquidPack(1000, "بطری ۱ لیتری"),
  }),
  defineFood({
    slug: "packaged_greek_yogurt_1kg",
    nameFa: "ماست یونانی (بسته ۱ کیلوگرمی)",
    nameEn: "Greek style yogurt 1kg",
    category: "dairy",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["ماست یونانی", "ماست", "yogurt"],
    nutrients: n(121, 4.6, 3.2, 10, 0.5, {
      sugarG: 3.2,
      saturatedFatG: 6.6,
      sodiumMg: 40,
    }),
    portions: wholePack(1000, "بسته"),
  }),
  defineFood({
    slug: "packaged_biscuit_prince_300g",
    nameFa: "بیسکویت پرینس (بسته ۳۰۰ گرمی)",
    nameEn: "Prince biscuit 300g",
    category: "packaged",
    preparationMethod: "baked",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["بیسکویت", "پرینس", "بیسکویت گندمی", "biscuit", "cracker"],
    nutrients: n(467, 6.3, 69, 17, 4, {
      sugarG: 32,
      saturatedFatG: 5.6,
      sodiumMg: 196,
    }),
    portions: wholePack(300, "بسته"),
  }),
  defineFood({
    slug: "packaged_digestive_biscuit_400g",
    nameFa: "بیسکویت دیجستیو (بسته ۴۰۰ گرمی)",
    nameEn: "Digestive wheat biscuit 400g",
    category: "packaged",
    preparationMethod: "baked",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["دیجستیو", "بیسکویت دیجستیو", "digestive"],
    nutrients: n(461.5, 6, 70, 17, 3.6, {
      sugarG: 17,
      saturatedFatG: 2,
      sodiumMg: 641,
    }),
    portions: wholePack(400, "بسته"),
  }),
  defineFood({
    slug: "packaged_rice_crackers_85g",
    nameFa: "کراکر برنجی با نمک دریا (بسته ۸۵ گرمی)",
    nameEn: "Rice crackers sea salt 85g",
    category: "packaged",
    preparationMethod: "baked",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["کراکر برنجی", "برگه برنجی", "rice crackers"],
    nutrients: n(429, 6.9, 82, 8, 0.8, {
      sugarG: 0.8,
      saturatedFatG: 2,
      sodiumMg: 440,
    }),
    portions: wholePack(85, "بسته"),
  }),
  defineFood({
    slug: "packaged_mixed_nuts_200g",
    nameFa: "آجیل مخلوط (بسته ۲۰۰ گرمی)",
    nameEn: "Mixed roasted nuts 200g",
    category: "nut",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["آجیل", "مغزها", "آجیل مخلوط", "mixed nuts"],
    nutrients: n(507, 15.5, 37.2, 31.6, 10, {
      sugarG: 26.8,
      saturatedFatG: 4.6,
      sodiumMg: 12,
    }),
    portions: wholePack(200, "بسته"),
  }),
  defineFood({
    slug: "packaged_doogh_1l",
    nameFa: "دوغ صنعتی (بطری ۱ لیتری)",
    nameEn: "Ayran / doogh 1000ml",
    category: "drink",
    preparationMethod: "mixed",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["دوغ", "دوغ بسته بندی", "doogh", "ayran"],
    nutrients: n(33, 1.5, 1.9, 2.2, 0, {
      sugarG: 1.9,
      saturatedFatG: 1.8,
      sodiumMg: 192,
    }),
    portions: liquidPack(1000, "بطری ۱ لیتری"),
  }),
  defineFood({
    slug: "packaged_thai_peanut_noodles_155g",
    nameFa: "نودل برنجی با سس بادام‌زمینی (بسته ۱۵۵ گرمی)",
    nameEn: "Thai peanut noodle kit 155g",
    category: "packaged",
    preparationMethod: "dried",
    sourceKey: "openfoodfacts",
    verificationStatus: "verified",
    confidence: "high",
    aliases: ["نودل بادام زمینی", "نودل تایی", "نودل"],
    nutrients: n(385, 9.6, 71.2, 7.7, 1.9, {
      sugarG: 13.5,
      saturatedFatG: 1.9,
      sodiumMg: 288,
    }),
    portions: wholePack(155, "بسته"),
  }),
];

/**
 * The packaged products themselves.
 *
 * The allergens below are the ones the PACK's own label declares — read off
 * the Open Food Facts allergen tags of each product and mapped onto the
 * shared vocabulary by hand. Where a product declares nothing, the list is
 * EMPTY — and the app then says «the label declares no allergen» rather
 * than claiming the product is safe.
 */
export const PACKAGED_PRODUCTS: PackagedProductSeed[] = [
  {
    slug: "lays_salted_chips_150g",
    foodId: "food_packaged_lays_salted_chips_150g",
    barcode: "4062139005864",
    brandFa: "لیز",
    productNameFa: "چیپس سیب‌زمینی نمکی ۱۵۰ گرمی",
    packageSizeG: 150,
    allergens: [],
    sourceRef: "4062139005864",
  },
  {
    slug: "nutella_400g",
    foodId: "food_packaged_nutella_400g",
    barcode: "3017620422003",
    brandFa: "نوتلا (فررو)",
    productNameFa: "نوتلا ۴۰۰ گرمی",
    packageSizeG: 400,
    allergens: ["dairy", "nuts", "soy"],
    sourceRef: "3017620422003",
  },
  {
    slug: "coca_cola_330ml",
    foodId: "food_packaged_coca_cola_330ml",
    barcode: "5449000000996",
    brandFa: "کوکاکولا",
    productNameFa: "نوشابه کوکاکولا ۳۳۰ میلی‌لیتری",
    packageSizeG: 330,
    allergens: [],
    sourceRef: "5449000000996",
  },
  {
    slug: "granola_original_200g",
    foodId: "food_packaged_granola_200g",
    barcode: "7622210601988",
    brandFa: "ال‌یو",
    productNameFa: "گرانولا اوریجینال ۲۰۰ گرمی",
    packageSizeG: 200,
    allergens: ["gluten", "dairy", "soy"],
    sourceRef: "7622210601988",
  },
  {
    slug: "nakd_protein_bar_135g",
    foodId: "food_packaged_nakd_protein_bar_135g",
    barcode: "5060088700112",
    brandFa: "نکد",
    productNameFa: "بار پروتئین کاکائویی ۱۳۵ گرمی",
    packageSizeG: 135,
    allergens: ["nuts", "peanut"],
    sourceRef: "5060088700112",
  },
  {
    slug: "milk_chocolate_hazelnut_100g",
    foodId: "food_packaged_milk_chocolate_100g",
    barcode: "20005771",
    brandFa: "فین کاره",
    productNameFa: "شکلات شیری با فندق ۱۰۰ گرمی",
    packageSizeG: 100,
    allergens: ["dairy", "nuts", "soy"],
    sourceRef: "20005771",
  },
  {
    slug: "tropicana_orange_juice_1l",
    foodId: "food_packaged_orange_juice_1l",
    barcode: "3502110009449",
    brandFa: "تروپیکانا",
    productNameFa: "آب پرتقال ۱ لیتری",
    packageSizeG: 1000,
    allergens: [],
    sourceRef: "3502110009449",
  },
  {
    slug: "greek_yogurt_1kg",
    foodId: "food_packaged_greek_yogurt_1kg",
    barcode: "20047559",
    brandFa: "پیلوس",
    productNameFa: "ماست یونانی ۱ کیلوگرمی",
    packageSizeG: 1000,
    allergens: ["dairy"],
    sourceRef: "20047559",
  },
  {
    slug: "prince_biscuit_300g",
    foodId: "food_packaged_biscuit_prince_300g",
    barcode: "7622210449283",
    brandFa: "پرینس",
    productNameFa: "بیسکویت پرینس ۳۰۰ گرمی",
    packageSizeG: 300,
    allergens: ["egg", "gluten", "dairy", "soy"],
    sourceRef: "7622210449283",
  },
  {
    slug: "digestive_biscuit_400g",
    foodId: "food_packaged_digestive_biscuit_400g",
    barcode: "4056489356042",
    brandFa: "سوندی",
    productNameFa: "بیسکویت دیجستیو ۴۰۰ گرمی",
    packageSizeG: 400,
    allergens: ["gluten"],
    sourceRef: "4056489356042",
  },
  {
    slug: "rice_crackers_sea_salt_85g",
    foodId: "food_packaged_rice_crackers_85g",
    barcode: "3609200010054",
    brandFa: "نیچر ایدیکتس",
    productNameFa: "کراکر برنجی با نمک دریا ۸۵ گرمی",
    packageSizeG: 85,
    allergens: ["soy"],
    sourceRef: "3609200010054",
  },
  {
    slug: "mixed_nuts_200g",
    foodId: "food_packaged_mixed_nuts_200g",
    barcode: "4056489124320",
    brandFa: "آلستو",
    productNameFa: "آجیل مخلوط برشته ۲۰۰ گرمی",
    packageSizeG: 200,
    allergens: ["nuts", "peanut"],
    sourceRef: "4056489124320",
  },
  {
    slug: "doogh_1l",
    foodId: "food_packaged_doogh_1l",
    barcode: "4056489177463",
    brandFa: "پیلوس",
    productNameFa: "دوغ ۱ لیتری",
    packageSizeG: 1000,
    allergens: ["dairy"],
    sourceRef: "4056489177463",
  },
  {
    slug: "thai_peanut_noodles_155g",
    foodId: "food_packaged_thai_peanut_noodles_155g",
    barcode: "0737628064502",
    brandFa: "تای کیچن",
    productNameFa: "نودل برنجی با سس بادام‌زمینی ۱۵۵ گرمی",
    packageSizeG: 155,
    allergens: ["peanut", "sesame", "soy"],
    sourceRef: "0737628064502",
  },
];

/** The seed's own version, so the data can be re-seeded idempotently. */
export const PACKAGED_PRODUCT_SEED_VERSION = "packaged-v1 (2026-12)";
